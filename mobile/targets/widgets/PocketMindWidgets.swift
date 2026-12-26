// Entry point of the widget extension.

import SwiftUI
import WidgetKit

@main
struct PocketMindWidgetBundle: WidgetBundle {
  var body: some Widget {
    QuickAskWidget()
    InboxWidget()
    BriefingWidget()
    ResearchLiveActivity()
    AskControl()
    CameraControl()
  }
}

/// Control Center / Lock Screen / Action button: open a new chat.
struct AskControl: ControlWidget {
  static let kind = "com.kaushikmaddula.pocketmind.control.ask"

  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: Self.kind) {
      ControlWidgetButton(action: PMNewChatIntent()) {
        Label("Ask PocketMind", systemImage: "sparkles")
      }
    }
    .displayName("Ask PocketMind")
    .description("Open a new PocketMind chat.")
  }
}

/// Control Center: open camera "look" mode.
struct CameraControl: ControlWidget {
  static let kind = "com.kaushikmaddula.pocketmind.control.camera"

  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: Self.kind) {
      ControlWidgetButton(action: PMAskWithCameraIntent()) {
        Label("Ask with camera", systemImage: "camera.viewfinder")
      }
    }
    .displayName("Ask with camera")
    .description("Point your camera at something and ask PocketMind.")
  }
}
