// Asks WidgetKit and Control Center to redraw after the shared snapshot changes.

import WidgetKit

enum PMWidgets {
  static let kinds = ["QuickAsk", "Inbox", "Briefing"]

  static func reload(kind: String? = nil) {
    if let kind {
      WidgetCenter.shared.reloadTimelines(ofKind: kind)
    } else {
      WidgetCenter.shared.reloadAllTimelines()
      ControlCenter.shared.reloadAllControls()
    }
  }
}
