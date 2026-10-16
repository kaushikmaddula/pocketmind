// PocketMind — code shared by the app, the widget extension and the share extension.
// `@bacons/apple-targets` links every file in `targets/_shared/` into all targets, so keep this dependency-free
// (Foundation + Security only) and small.

import Foundation
import Security

enum PM {
  /// App Group shared by the app and its extensions. Mirrors `PocketMindAppGroup` in the app's Info.plist.
  static let appGroup = "group.com.kaushikmaddula.pocketmind"
  static let scheme = "pocketmind"
  static let keychainService = "com.kaushikmaddula.pocketmind.brain"
  static let tokenAccount = "owner-token"
  static let baseURLKey = "brain.baseURL"

  static var defaults: UserDefaults { UserDefaults(suiteName: appGroup) ?? .standard }

  /// Root of the shared container, or nil when the App Group entitlement is missing (misconfigured build).
  static var containerURL: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
  }
}

// MARK: - Keychain (owner token)

/// Stores secrets in the Keychain under the App Group, so widgets, Siri intents and the share extension can call
/// the Brain. `AfterFirstUnlock` lets widgets refresh while the phone is locked.
enum PMKeychain {
  private static func baseQuery(account: String, group: String?) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: PM.keychainService,
      kSecAttrAccount as String: account,
    ]
    if let group { query[kSecAttrAccessGroup as String] = group }
    return query
  }

  @discardableResult
  static func set(_ value: String?, account: String = PM.tokenAccount) -> Bool {
    // Try the shared group first; fall back to the app's own keychain when the entitlement is missing
    // (errSecMissingEntitlement on unsigned builds) so the app itself keeps working.
    for group in [PM.appGroup, nil] as [String?] {
      let query = baseQuery(account: account, group: group)
      SecItemDelete(query as CFDictionary)
      guard let value else { return true }
      var add = query
      add[kSecValueData as String] = Data(value.utf8)
      add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
      let status = SecItemAdd(add as CFDictionary, nil)
      if status == errSecSuccess { return true }
      if status != errSecMissingEntitlement { return false }
    }
    return false
  }

  static func get(account: String = PM.tokenAccount) -> String? {
    for group in [PM.appGroup, nil] as [String?] {
      var query = baseQuery(account: account, group: group)
      query[kSecReturnData as String] = true
      query[kSecMatchLimit as String] = kSecMatchLimitOne
      var item: CFTypeRef?
      if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data {
        return String(data: data, encoding: .utf8)
      }
    }
    return nil
  }
}

// MARK: - Brain connection settings

struct PMBrainConfig {
  var baseURL: URL
  var token: String

  static func load() -> PMBrainConfig? {
    guard let raw = PM.defaults.string(forKey: PM.baseURLKey), let url = URL(string: raw),
          let token = PMKeychain.get(), !token.isEmpty else { return nil }
    return PMBrainConfig(baseURL: url, token: token)
  }

  static func save(baseURL: String?, token: String?) {
    if let baseURL, !baseURL.isEmpty {
      PM.defaults.set(baseURL.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "/+$", with: "", options: .regularExpression), forKey: PM.baseURLKey)
    } else {
      PM.defaults.removeObject(forKey: PM.baseURLKey)
    }
    PMKeychain.set(token)
  }
}

// MARK: - Deep links (paths match the app's Expo Router routes; see mobile/src/native/links.ts)

enum PMLink {
  static func make(_ path: String, _ query: [String: String?] = [:]) -> URL {
    var components = URLComponents()
    components.scheme = PM.scheme
    // pocketmind://chat/new → host "chat", path "/new". Expo Router reads host + path as the route.
    let parts = path.split(separator: "/", maxSplits: 1).map(String.init)
    components.host = parts.first
    components.path = parts.count > 1 ? "/" + parts[1] : ""
    let items = query.compactMap { key, value in value.flatMap { $0.isEmpty ? nil : URLQueryItem(name: key, value: $0) } }
    components.queryItems = items.isEmpty ? nil : items.sorted { $0.name < $1.name }
    return components.url ?? URL(string: "\(PM.scheme)://")!
  }

  static func newChat(prompt: String? = nil) -> URL { make("chat/new", ["prompt": prompt]) }
  static func chat(_ id: String) -> URL { make("chat/\(id)") }
  static func task(_ id: String) -> URL { make("tasks/\(id)") }
  static func approval(_ id: String) -> URL { make("approvals/\(id)") }
  static var inbox: URL { make("inbox") }
  static var briefing: URL { make("briefing") }
  static var camera: URL { make("camera") }
  static var library: URL { make("library") }
  static func research(prompt: String? = nil) -> URL { make("research/new", ["prompt": prompt]) }
  static func share(_ id: String) -> URL { make("share/\(id)") }
}

// MARK: - Text helpers

enum PMText {
  /// Markdown → short plain text for widgets, Siri dialogs and notifications.
  static func plain(_ markdown: String, limit: Int = 600) -> String {
    var text = markdown
    let rules: [(String, String)] = [
      (#"```[\s\S]*?```"#, ""),            // code blocks
      (#"!\[[^\]]*\]\([^)]*\)"#, ""),      // images
      (#"\[([^\]]+)\]\([^)]*\)"#, "$1"),   // links → label
      (#"(?m)^[ \t]{0,3}#{1,6}[ \t]*"#, ""),     // headings
      (#"(?m)^[ \t]*[-*+][ \t]+"#, "• "),        // bullets
      (#"(?m)^[ \t]*>[ \t]?"#, ""),              // quotes
      (#"[*_~`]+"#, ""),                   // emphasis/code marks
      (#"\n{3,}"#, "\n\n"),
    ]
    for (pattern, template) in rules {
      text = text.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
    }
    text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.count > limit {
      let end = text.index(text.startIndex, offsetBy: limit)
      text = String(text[..<end]).trimmingCharacters(in: .whitespacesAndNewlines) + "…"
    }
    return text
  }

  static func title(from text: String, limit: Int = 60) -> String {
    let firstLine = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? text
    let trimmed = firstLine.trimmingCharacters(in: .whitespaces)
    return trimmed.count > limit ? String(trimmed.prefix(limit)) + "…" : (trimmed.isEmpty ? "Untitled" : trimmed)
  }
}
