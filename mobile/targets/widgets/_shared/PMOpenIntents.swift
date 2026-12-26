// Intents that open the app at a deep link. Linked into the app AND the widget extension: controls run their
// intent from the extension, and `openAppWhenRun` intents must also exist in the app target
// (https://developer.apple.com/forums/thread/763851).

import AppIntents
import Foundation

/// Opens PocketMind on a fresh chat — used by the Control Center control, the Action button and Siri.
struct PMNewChatIntent: AppIntent, ControlConfigurationIntent {
  static let title: LocalizedStringResource = "New PocketMind chat"
  static let description = IntentDescription("Open PocketMind on a new chat.")
  static let openAppWhenRun: Bool = true
  static let isDiscoverable: Bool = true

  @Parameter(title: "Prompt", description: "Optional text to start the chat with")
  var prompt: String?

  init() {}
  init(prompt: String?) { self.prompt = prompt }

  @MainActor
  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(PMLink.newChat(prompt: prompt)))
  }
}

/// Opens any PocketMind deep link. Not shown in Shortcuts; used by snippets ("Open in app") and controls.
struct PMOpenLinkIntent: AppIntent {
  static let title: LocalizedStringResource = "Open in PocketMind"
  static let openAppWhenRun: Bool = true
  static let isDiscoverable: Bool = false

  @Parameter(title: "Link")
  var link: String

  init() {}
  init(url: URL) { link = url.absoluteString }

  @MainActor
  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(URL(string: link) ?? PMLink.newChat()))
  }
}

/// Opens the camera "look" mode.
struct PMAskWithCameraIntent: AppIntent, ControlConfigurationIntent {
  static let title: LocalizedStringResource = "Ask PocketMind with camera"
  static let description = IntentDescription("Point the camera at something and ask about it.")
  static let openAppWhenRun: Bool = true
  static let isDiscoverable: Bool = true

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(PMLink.camera))
  }
}
