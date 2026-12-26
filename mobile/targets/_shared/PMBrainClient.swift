// Minimal Brain client for native surfaces (Siri/App Intents, widgets, share extension, push actions).
// Mirrors shared/protocol.ts; decodes only the fields native code needs, tolerantly.

import Foundation

struct PMBrainError: LocalizedError {
  var code: String
  var message: String
  var errorDescription: String? { message }

  static let notConnected = PMBrainError(code: "not_connected", message: "Open PocketMind once to connect it to your Brain.")
}

struct PMTask: Decodable {
  struct Step: Decodable { var title: String?; var status: String? }
  var id: String
  var title: String
  var status: String
  var steps: [Step]?
  var conversationId: String?
}

struct PMApproval: Decodable {
  var id: String
  var title: String
  var tool: String?
  var risk: String?
  var status: String?
}

struct PMBriefing: Decodable {
  var id: String?
  var date: String
  var markdown: String
  var createdAt: Double?
}

struct PMLibraryItem: Decodable {
  var id: String
  var title: String
  var status: String?
}

struct PMAttachment: Decodable {
  var id: String
  var name: String?
}

struct PMAskResult {
  var conversationId: String?
  var text: String
  /// false when we stopped waiting (the Brain keeps working; the full answer is in the chat).
  var finished: Bool
}

final class PMBrainClient {
  let config: PMBrainConfig
  private let session: URLSession

  init(config: PMBrainConfig, timeout: TimeInterval = 30) {
    self.config = config
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = timeout
    configuration.waitsForConnectivity = false
    session = URLSession(configuration: configuration)
  }

  /// nil when the app hasn't stored a Brain URL + token yet.
  static func configured(timeout: TimeInterval = 30) -> PMBrainClient? {
    PMBrainConfig.load().map { PMBrainClient(config: $0, timeout: timeout) }
  }

  static func require(timeout: TimeInterval = 30) throws -> PMBrainClient {
    guard let client = configured(timeout: timeout) else { throw PMBrainError.notConnected }
    return client
  }

  // MARK: Plumbing

  private func makeRequest(_ method: String, _ path: String, json: Any? = nil) throws -> URLRequest {
    guard let url = URL(string: "/v1" + path, relativeTo: config.baseURL) else {
      throw PMBrainError(code: "bad_request", message: "Bad Brain URL")
    }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let json {
      request.httpBody = try JSONSerialization.data(withJSONObject: json)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    return request
  }

  private func check(_ response: URLResponse, _ data: Data) throws {
    guard let http = response as? HTTPURLResponse else { throw PMBrainError(code: "internal", message: "No response") }
    guard (200..<300).contains(http.statusCode) else {
      if let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         let error = object["error"] as? [String: Any] {
        throw PMBrainError(code: error["code"] as? String ?? "internal", message: error["message"] as? String ?? "Brain error \(http.statusCode)")
      }
      throw PMBrainError(code: http.statusCode == 401 ? "unauthorized" : "internal",
                         message: http.statusCode == 401 ? "The Brain rejected the saved token." : "Brain error \(http.statusCode)")
    }
  }

  func send<T: Decodable>(_ method: String, _ path: String, json: Any? = nil, as type: T.Type = T.self) async throws -> T {
    let (data, response) = try await session.data(for: makeRequest(method, path, json: json))
    try check(response, data)
    return try JSONDecoder().decode(T.self, from: data)
  }

  // MARK: Endpoints

  /// POST /v1/chat and collect the streamed answer. Stops waiting after `waitSeconds` and returns what arrived.
  func ask(_ text: String, effort: String = "auto", waitSeconds: Double = 25) async throws -> PMAskResult {
    var request = try makeRequest("POST", "/chat", json: [
      "text": text,
      "clientRequestId": UUID().uuidString,
      "options": ["effort": effort],
    ])
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    request.timeoutInterval = waitSeconds + 5

    let collector = AnswerCollector()
    let stream = Task { () throws -> Void in
      let (bytes, response) = try await session.bytes(for: request)
      if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
        var body = Data()
        for try await byte in bytes { body.append(byte); if body.count > 4096 { break } }
        try check(response, body)
      }
      for try await line in bytes.lines {
        guard line.hasPrefix("data:") else { continue }
        let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
        guard let data = payload.data(using: .utf8),
              let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
        if try await collector.apply(event) { return }
      }
    }
    let timer = Task { try await Task.sleep(nanoseconds: UInt64(waitSeconds * 1_000_000_000)); stream.cancel() }
    defer { timer.cancel() }
    do {
      try await stream.value
    } catch is CancellationError {
      // timed out — fall through with partial text
    } catch let error as URLError where error.code == .cancelled {
      // timed out
    }
    return await collector.result()
  }

  func createTask(prompt: String, kind: String = "research", depth: String = "standard") async throws -> PMTask {
    try await send("POST", "/tasks", json: ["kind": kind, "prompt": prompt, "depth": depth, "notify": true])
  }

  func addNote(title: String, text: String) async throws -> PMLibraryItem {
    try await send("POST", "/library", json: ["kind": "note", "title": title, "text": text])
  }

  func addURL(_ url: String) async throws -> PMLibraryItem {
    let isYouTube = url.contains("youtube.com/") || url.contains("youtu.be/")
    return try await send("POST", "/library", json: ["kind": isYouTube ? "youtube" : "url", "url": url])
  }

  func addFile(attachmentId: String) async throws -> PMLibraryItem {
    try await send("POST", "/library", json: ["kind": "file", "attachmentId": attachmentId])
  }

  /// POST /v1/attachments with the raw file bytes.
  func upload(fileURL: URL, mime: String, name: String) async throws -> PMAttachment {
    var request = try makeRequest("POST", "/attachments")
    request.setValue(mime, forHTTPHeaderField: "Content-Type")
    request.setValue(name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "file", forHTTPHeaderField: "X-Filename")
    request.timeoutInterval = 120
    let (data, response) = try await session.upload(for: request, fromFile: fileURL)
    try check(response, data)
    return try JSONDecoder().decode(PMAttachment.self, from: data)
  }

  func decide(approvalId: String, approve: Bool) async throws -> PMApproval {
    try await send("POST", "/approvals/\(approvalId)", json: ["decision": approve ? "approve" : "reject"])
  }

  func briefing() async throws -> PMBriefing {
    try await send("GET", "/briefing")
  }

  func pendingApprovals() async throws -> [PMApproval] {
    struct Wrapper: Decodable { var approvals: [PMApproval] }
    return try await send("GET", "/approvals?status=pending", as: Wrapper.self).approvals
  }

  /// GET /v1/tasks?status=running. The list shape isn't pinned in protocol.ts, so accept
  /// `{ tasks: [] }`, `{ items: [] }` (Page) or a bare array.
  func runningTasks() async throws -> [PMTask] {
    let (data, response) = try await session.data(for: makeRequest("GET", "/tasks?status=running"))
    try check(response, data)
    struct Tasks: Decodable { var tasks: [PMTask] }
    struct Items: Decodable { var items: [PMTask] }
    let decoder = JSONDecoder()
    if let wrapped = try? decoder.decode(Tasks.self, from: data) { return wrapped.tasks }
    if let page = try? decoder.decode(Items.self, from: data) { return page.items }
    return try decoder.decode([PMTask].self, from: data)
  }

  /// Pulls approvals, running tasks and the briefing into the shared snapshot. Each part is best-effort.
  func refreshSnapshot() async {
    async let approvals = try? pendingApprovals()
    async let tasks = try? runningTasks()
    async let brief = try? briefing()
    let (a, t, b) = await (approvals, tasks, brief)
    guard PMBrainConfig.load() == config else { return }
    PMCacheStore.update { snapshot in
      if let a {
        snapshot.pendingApprovals = a.count
        snapshot.approvals = a.prefix(3).map { .init(id: $0.id, title: $0.title, tool: $0.tool, risk: $0.risk) }
      }
      if let t {
        let running = t.filter { $0.status == "running" || $0.status == "queued" || $0.status == "waiting" }
        snapshot.runningTasks = running.count
        snapshot.tasks = running.prefix(3).map { task in
          let steps = task.steps ?? []
          let current = steps.last(where: { $0.status == "running" }) ?? steps.last
          return .init(id: task.id, title: task.title, status: task.status, step: current?.title, progress: nil)
        }
      }
      if let b {
        snapshot.briefing = .init(id: b.id, date: b.date, summary: PMText.plain(b.markdown, limit: 900), createdAt: b.createdAt)
      }
    }
  }
}

/// Applies BrainEvents (shared/protocol.ts) in order. Returns true once the run is finished.
private actor AnswerCollector {
  private var text = ""
  private var conversationId: String?
  private var finished = false

  func apply(_ event: [String: Any]) throws -> Bool {
    switch event["type"] as? String {
    case "run": conversationId = event["conversationId"] as? String
    case "text": text += event["delta"] as? String ?? ""
    case "replace": text = event["text"] as? String ?? text
    case "done":
      if let message = event["message"] as? [String: Any] {
        text = message["text"] as? String ?? text
        conversationId = conversationId ?? message["conversationId"] as? String
      }
      finished = true
      return true
    case "error":
      let failure = PMBrainError(code: event["code"] as? String ?? "internal", message: event["message"] as? String ?? "The Brain hit an error.")
      // Keep a partial answer if one already streamed; otherwise surface the error to Siri.
      if text.isEmpty { throw failure }
      finished = true
      return true
    default: break
    }
    return false
  }

  func result() -> PMAskResult {
    PMAskResult(conversationId: conversationId, text: text, finished: finished)
  }
}
