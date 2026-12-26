// JS bridge for PocketMind's iOS integrations. Inline module (compiled into the app target), so it shares types
// with targets/_shared and targets/widgets/_shared. TypeScript wrapper: mobile/src/native/bridge.ts.

internal import ExpoModulesCore
import Foundation

struct PMGenerateOptions: Record {
  @Field var instructions: String?
  @Field var temperature: Double?
  @Field var maxTokens: Int?

  var native: PMOnDeviceModel.Options {
    PMOnDeviceModel.Options(instructions: instructions, temperature: temperature, maxTokens: maxTokens)
  }
}

struct PMActivityState: Record {
  @Field var step: String = ""
  @Field var progress: Double?
  @Field var status: String = "running"
  @Field var detail: String?

  var native: ResearchActivityAttributes.ContentState {
    .init(step: step, progress: progress, status: status, detail: detail)
  }
}

/// Running on-device streams by request id. Module functions run on different threads, so guard with a lock.
private final class PMStreamRegistry: @unchecked Sendable {
  private let lock = NSLock()
  private var tasks: [String: Task<Void, Never>] = [:]

  func set(_ id: String, _ task: Task<Void, Never>?) {
    lock.lock(); defer { lock.unlock() }
    tasks[id]?.cancel()
    tasks[id] = task
  }

  func finish(_ id: String) {
    lock.lock(); defer { lock.unlock() }
    tasks[id] = nil
  }
}

final class PocketMindNative: Module {
  private let dictation = PMDictation()
  private let streams = PMStreamRegistry()

  func definition() -> ModuleDefinition {
    Name("PocketMindNative")

    Events("onDeviceModelText", "onApprovalHandled", "onDictation")

    Function("startDictation") { (id: String) in
      DispatchQueue.main.async { [weak self] in
        self?.dictation.begin(id) { [weak self] event in self?.sendEvent("onDictation", event) }
      }
    }
    Function("stopDictation") { (id: String, discard: Bool) in
      DispatchQueue.main.async { [weak self] in self?.dictation.stop(id, discard: discard) }
    }
    OnDestroy { [dictation = self.dictation] in
      DispatchQueue.main.async { dictation.finish("cancelled") }
    }

    OnCreate { [weak self] in
      PMNotificationActions.shared.install()
      PMNotificationActions.shared.onHandled = { approvalId, decision, ok in
        self?.sendEvent("onApprovalHandled", ["approvalId": approvalId, "decision": decision, "ok": ok])
      }
    }

    Constant("appGroup") { PM.appGroup }
    Constant("appGroupPath") { PM.containerURL?.path ?? "" }

    // MARK: Brain connection (token → shared Keychain, URL → App Group defaults)

    Function("setBrainConfig") { (baseURL: String?, token: String?) -> Bool in
      let saved = PMBrainConfig.save(baseURL: baseURL, token: token)
      if !saved || token == nil { PMCacheStore.write(PMSnapshot()) }
      PMWidgets.reload()
      return saved
    }

    Function("getBrainConfigStatus") { () -> [String: Any] in
      let config = PMBrainConfig.load()
      return ["connected": config != nil, "baseURL": config?.baseURL.absoluteString as Any, "hasToken": config != nil]
    }

    // MARK: Widget snapshot

    Function("writeWidgetSnapshot") { (json: String) -> Bool in
      guard PMCacheStore.writeJSON(Data(json.utf8)) else { return false }
      PMWidgets.reload()
      return true
    }

    Function("readWidgetSnapshot") { () -> String in
      guard let data = try? JSONEncoder().encode(PMCacheStore.read()) else { return "{}" }
      return String(data: data, encoding: .utf8) ?? "{}"
    }

    Function("reloadWidgets") { (kind: String?) in
      PMWidgets.reload(kind: kind)
    }

    AsyncFunction("refreshWidgetsFromBrain") { () async -> Bool in
      guard let client = PMBrainClient.configured(timeout: 15) else { return false }
      await client.refreshSnapshot()
      PMWidgets.reload()
      return true
    }

    /// Runs a question through the exact path Siri's "Ask PocketMind" uses (Swift client, SSE until `done`).
    /// For diagnostics and the Settings "test Siri connection" button; the app's chat uses its own client.
    AsyncFunction("askViaNative") { (text: String, waitSeconds: Double) async throws -> [String: Any] in
      let answer = try await PMBrainClient.require(timeout: waitSeconds + 10).ask(text, effort: "quick", waitSeconds: waitSeconds)
      return ["text": answer.text, "conversationId": answer.conversationId as Any, "finished": answer.finished]
    }

    // MARK: Share inbox

    Function("listSharedPayloads") { () -> [[String: Any]] in
      PMShareInbox.list().map(Self.serialize)
    }

    Function("getSharedPayload") { (id: String) -> [String: Any]? in
      PMShareInbox.load(id).map(Self.serialize)
    }

    Function("removeSharedPayload") { (id: String) in
      PMShareInbox.remove(id)
    }

    // MARK: Push actions (JS fallback when the native delegate missed a cold-start response)

    Function("handleApprovalAction") { (approvalId: String, approve: Bool, title: String, notificationId: String) in
      PMNotificationActions.shared.decide(approvalId: approvalId, approve: approve, title: title, notificationId: notificationId)
    }

    // MARK: Live Activity (deep research)

    Function("areLiveActivitiesEnabled") { () -> Bool in PMLiveActivities.enabled }

    AsyncFunction("startResearchActivity") { (taskId: String, title: String, state: PMActivityState) async throws -> String in
      try await PMLiveActivities.start(taskId: taskId, title: title, state: state.native)
    }

    AsyncFunction("updateResearchActivity") { (taskId: String, state: PMActivityState) async -> Bool in
      await PMLiveActivities.update(taskId: taskId, state: state.native)
    }

    AsyncFunction("endResearchActivity") { (taskId: String, state: PMActivityState?, immediate: Bool) async -> Bool in
      await PMLiveActivities.end(taskId: taskId, state: state?.native, immediate: immediate)
    }

    Function("listResearchActivities") { () -> [[String: Any]] in PMLiveActivities.list() }

    // MARK: On-device model (Apple Foundation Models)

    Function("onDeviceAvailability") { () -> [String: Any] in PMOnDeviceModel.availability() }

    AsyncFunction("onDeviceGenerate") { (prompt: String, options: PMGenerateOptions) async throws -> String in
      try await PMOnDeviceModel.generate(prompt, options.native)
    }

    /// Streams text via `onDeviceModelText` events ({ requestId, text, done, error? }).
    Function("onDeviceStream") { [weak self] (requestId: String, prompt: String, options: PMGenerateOptions) in
      guard let self else { return }
      let native = options.native
      let emit: @Sendable ([String: Any]) -> Void = { [weak self] body in self?.sendEvent("onDeviceModelText", body) }
      let registry = streams
      registry.set(requestId, Task {
        do {
          let final = try await PMOnDeviceModel.stream(prompt, native) { text in
            emit(["requestId": requestId, "text": text, "done": false])
          }
          emit(["requestId": requestId, "text": final, "done": true])
        } catch {
          emit(["requestId": requestId, "text": "", "done": true, "error": error.localizedDescription])
        }
        registry.finish(requestId)
      })
    }

    Function("onDeviceCancel") { [weak self] (requestId: String) in
      self?.streams.set(requestId, nil)
    }
  }

  private static func serialize(_ payload: PMSharedPayload) -> [String: Any] {
    let folder = PMShareInbox.folder(for: payload.id)
    return [
      "id": payload.id,
      "createdAt": payload.createdAt,
      "intent": payload.intent,
      "note": payload.note as Any,
      "text": payload.text as Any,
      "urls": payload.urls,
      "files": payload.files.map { file in
        [
          "name": file.name,
          "mime": file.mime,
          "size": file.size,
          "uri": folder?.appendingPathComponent(file.file).absoluteString ?? "",
        ] as [String: Any]
      },
    ]
  }
}
