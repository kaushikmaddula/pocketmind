// The small snapshot the app (and the extensions themselves) write for widgets, Siri and the share sheet.
// JSON shape is defined in TypeScript at mobile/src/native/types.ts (`WidgetSnapshot`) — keep both in sync.

import Foundation

struct PMSnapshot: Codable, Equatable {
  struct Briefing: Codable, Equatable {
    var id: String?
    var date: String
    var summary: String
    var createdAt: Double?
  }

  struct ApprovalItem: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var tool: String?
    var risk: String?
  }

  struct TaskItem: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var status: String
    var step: String?
    var progress: Double?
  }

  struct ChatItem: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var updatedAt: Double?
  }

  var updatedAt: Double = 0
  var ownerName: String?
  var briefing: Briefing?
  var pendingApprovals: Int = 0
  var approvals: [ApprovalItem] = []
  var runningTasks: Int = 0
  var tasks: [TaskItem] = []
  var recentChats: [ChatItem] = []
  var quickPrompts: [String] = []

  static let defaultPrompts = ["Summarise my day", "Draft a reply", "Explain this simply"]

  var promptsOrDefault: [String] { quickPrompts.isEmpty ? Self.defaultPrompts : quickPrompts }

  /// Decoding is lenient: a missing field never blanks the whole widget.
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    updatedAt = (try? c.decode(Double.self, forKey: .updatedAt)) ?? 0
    ownerName = try? c.decode(String.self, forKey: .ownerName)
    briefing = try? c.decode(Briefing.self, forKey: .briefing)
    pendingApprovals = (try? c.decode(Int.self, forKey: .pendingApprovals)) ?? 0
    approvals = (try? c.decode([ApprovalItem].self, forKey: .approvals)) ?? []
    runningTasks = (try? c.decode(Int.self, forKey: .runningTasks)) ?? 0
    tasks = (try? c.decode([TaskItem].self, forKey: .tasks)) ?? []
    recentChats = (try? c.decode([ChatItem].self, forKey: .recentChats)) ?? []
    quickPrompts = (try? c.decode([String].self, forKey: .quickPrompts)) ?? []
  }

  init() {}
}

enum PMCacheStore {
  private static let fileName = "widget-snapshot.json"

  private static var fileURL: URL? {
    PM.containerURL?.appendingPathComponent(fileName)
  }

  static func read() -> PMSnapshot {
    guard PMBrainConfig.load() != nil, let url = fileURL, let data = try? Data(contentsOf: url),
          let snapshot = try? JSONDecoder().decode(PMSnapshot.self, from: data) else { return PMSnapshot() }
    return snapshot
  }

  /// Writes raw JSON from the app after validating that it decodes.
  @discardableResult
  static func writeJSON(_ data: Data) -> Bool {
    guard (try? JSONDecoder().decode(PMSnapshot.self, from: data)) != nil, let url = fileURL else { return false }
    return (try? data.write(to: url, options: .atomic)) != nil
  }

  @discardableResult
  static func write(_ snapshot: PMSnapshot) -> Bool {
    guard let url = fileURL, let data = try? JSONEncoder().encode(snapshot) else { return false }
    return (try? data.write(to: url, options: .atomic)) != nil
  }

  /// Read-modify-write used by native code (Siri, push actions, widget refresh).
  static func update(_ change: (inout PMSnapshot) -> Void) {
    guard let config = PMBrainConfig.load() else { return }
    var snapshot = read()
    change(&snapshot)
    snapshot.updatedAt = Date().timeIntervalSince1970 * 1000
    guard PMBrainConfig.load() == config else { return }
    write(snapshot)
  }
}
