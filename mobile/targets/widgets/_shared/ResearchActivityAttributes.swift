// Linked into both the app (which starts/updates the activity) and the widget extension (which draws it).
// ActivityKit matches the two by type name, so this file must be the single definition.

import ActivityKit
import Foundation

struct ResearchActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// current step label, e.g. "Reading 8 sources"
    var step: String
    /// 0...1; nil = indeterminate
    var progress: Double?
    /// "running" | "waiting" | "done" | "error"
    var status: String
    /// short result line shown when finished
    var detail: String?
  }

  var taskId: String
  var title: String
}
