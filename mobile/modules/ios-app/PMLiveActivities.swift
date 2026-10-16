// Starts, updates and ends the deep-research Live Activity. One activity per Brain task id.

import ActivityKit
import Foundation

enum PMLiveActivities {
  typealias State = ResearchActivityAttributes.ContentState

  static var enabled: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

  private static func find(_ taskId: String) -> Activity<ResearchActivityAttributes>? {
    Activity<ResearchActivityAttributes>.activities.first { $0.attributes.taskId == taskId }
  }

  /// Starts (or refreshes an existing) activity. Returns the ActivityKit id.
  static func start(taskId: String, title: String, state: State) async throws -> String {
    guard enabled else {
      throw PMBrainError(code: "live_activities_off", message: "Live Activities are turned off for PocketMind in Settings.")
    }
    if let existing = find(taskId) {
      await existing.update(ActivityContent(state: state, staleDate: staleDate()))
      return existing.id
    }
    let activity = try Activity.request(
      attributes: ResearchActivityAttributes(taskId: taskId, title: title),
      content: ActivityContent(state: state, staleDate: staleDate()),
      pushType: nil
    )
    return activity.id
  }

  @discardableResult
  static func update(taskId: String, state: State) async -> Bool {
    guard let activity = find(taskId) else { return false }
    await activity.update(ActivityContent(state: state, staleDate: staleDate()))
    return true
  }

  /// Ends with a final state. `immediate` removes it now; otherwise it lingers on the Lock Screen for 15 minutes.
  @discardableResult
  static func end(taskId: String, state: State?, immediate: Bool) async -> Bool {
    guard let activity = find(taskId) else { return false }
    let content = state.map { ActivityContent(state: $0, staleDate: nil) }
    let policy: ActivityUIDismissalPolicy = immediate ? .immediate : .after(Date().addingTimeInterval(15 * 60))
    await activity.end(content, dismissalPolicy: policy)
    return true
  }

  static func list() -> [[String: Any]] {
    Activity<ResearchActivityAttributes>.activities.map { activity in
      [
        "id": activity.id,
        "taskId": activity.attributes.taskId,
        "title": activity.attributes.title,
        "step": activity.content.state.step,
        "progress": activity.content.state.progress as Any,
        "status": activity.content.state.status,
      ]
    }
  }

  /// No update for 30 minutes → the system dims the activity instead of showing stale progress as current.
  private static func staleDate() -> Date { Date().addingTimeInterval(30 * 60) }
}
