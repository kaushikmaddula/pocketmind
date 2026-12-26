// Share inbox: the share extension drops payloads here and opens the app with pocketmind://share/<id>.
// Layout: <App Group>/Inbox/<id>/payload.json plus any copied files in the same folder.
// TypeScript mirror: `SharedPayload` in mobile/src/native/types.ts.

import Foundation

struct PMSharedFile: Codable, Equatable {
  var name: String
  var mime: String
  /// file name inside the payload folder
  var file: String
  var size: Int
}

struct PMSharedPayload: Codable, Equatable {
  var id: String
  var createdAt: Double
  /// "ask" | "library" | "task" — what the owner picked in the sheet
  var intent: String
  /// note the owner typed in the sheet
  var note: String?
  var text: String?
  var urls: [String]
  var files: [PMSharedFile]
  /// Brain ids when the extension already saved/created it directly
  var libraryItemIds: [String]?
  var taskId: String?
}

enum PMShareInbox {
  static var root: URL? { PM.containerURL?.appendingPathComponent("Inbox", isDirectory: true) }

  static func folder(for id: String) -> URL? {
    guard id.range(of: "^s[0-9]+-[a-f0-9]{6}$", options: .regularExpression) != nil else { return nil }
    return root?.appendingPathComponent(id, isDirectory: true)
  }

  static func newId() -> String {
    "s" + String(Int(Date().timeIntervalSince1970 * 1000)) + "-" + UUID().uuidString.prefix(6).lowercased()
  }

  static func save(_ payload: PMSharedPayload) throws {
    guard let folder = folder(for: payload.id) else { throw PMBrainError(code: "internal", message: "App Group unavailable") }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let data = try JSONEncoder().encode(payload)
    try data.write(to: folder.appendingPathComponent("payload.json"), options: .atomic)
  }

  static func load(_ id: String) -> PMSharedPayload? {
    guard let url = folder(for: id)?.appendingPathComponent("payload.json"), let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(PMSharedPayload.self, from: data)
  }

  /// Oldest first.
  static func list() -> [PMSharedPayload] {
    guard let root, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
    return names.compactMap(load).sorted { $0.createdAt < $1.createdAt }
  }

  static func remove(_ id: String) {
    guard let folder = folder(for: id) else { return }
    try? FileManager.default.removeItem(at: folder)
  }

  /// Drops payloads older than a week so the shared container can't grow forever.
  static func prune(olderThan seconds: Double = 7 * 24 * 3600) {
    let cutoff = (Date().timeIntervalSince1970 - seconds) * 1000
    for payload in list() where payload.createdAt < cutoff { remove(payload.id) }
  }
}
