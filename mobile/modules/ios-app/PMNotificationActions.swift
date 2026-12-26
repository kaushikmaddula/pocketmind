// Handles PocketMind push notifications natively, so they work even when JavaScript isn't running:
// - Approve / Reject buttons on approval notifications → POST /v1/approvals/:id from Swift.
// - Silent "refresh" pushes → refresh the widget snapshot and update a research Live Activity.
// Taps on the notification body are routed in JavaScript (see mobile/src/native/push.ts).
//
// Push payload contract (Expo push `data`, delivered under userInfo["body"]; raw APNs may put it at the top level):
//   { kind: "approval", approvalId, title? }              categoryId "pm_approval"
//   { kind: "task", taskId, conversationId? }              tap → task screen
//   { kind: "briefing" }                                   tap → briefing
//   { kind: "chat", conversationId }                       tap → chat
//   { kind: "refresh", taskId?, title?, step?, progress?, status? }   silent (content-available: 1)

internal import ExpoNotifications
import Foundation
import UIKit
import UserNotifications

enum PMNotificationIds {
  static let approvalCategory = "pm_approval"
  static let approve = "pm_approve"
  static let reject = "pm_reject"
}

final class PMNotificationActions: NotificationDelegate {
  static let shared = PMNotificationActions()

  /// Called by the JS bridge when an action was handled natively (so the app can refresh its inbox).
  var onHandled: ((_ approvalId: String, _ decision: String, _ ok: Bool) -> Void)?

  private var installed = false

  func install() {
    guard !installed else { return }
    installed = true
    NotificationCenterManager.shared.addDelegate(self)
  }

  static func data(from userInfo: [AnyHashable: Any]) -> [String: Any] {
    if let body = userInfo["body"] as? [String: Any] { return body }
    var flat: [String: Any] = [:]
    for (key, value) in userInfo { if let key = key as? String, key != "aps" { flat[key] = value } }
    return flat
  }

  // MARK: NotificationDelegate

  func didReceive(_ response: UNNotificationResponse, completionHandler: @escaping () -> Void) -> Bool {
    let action = response.actionIdentifier
    guard action == PMNotificationIds.approve || action == PMNotificationIds.reject else { return false }
    let content = response.notification.request.content
    let data = Self.data(from: content.userInfo)
    guard let approvalId = data["approvalId"] as? String else { return false }
    let approve = action == PMNotificationIds.approve
    let title = (data["title"] as? String) ?? content.body
    decide(approvalId: approvalId, approve: approve, title: title, notificationId: response.notification.request.identifier)
    // Return false so expo-notifications still records the response for JS (which refreshes, not re-decides).
    return false
  }

  func didReceive(_ userInfo: [AnyHashable: Any], completionHandler: @escaping (UIBackgroundFetchResult) -> Void) -> Bool {
    let data = Self.data(from: userInfo)
    guard data["kind"] as? String == "refresh" else { return false }
    Task {
      if let taskId = data["taskId"] as? String {
        let state = ResearchActivityAttributes.ContentState(
          step: data["step"] as? String ?? "Working",
          progress: data["progress"] as? Double,
          status: data["status"] as? String ?? "running",
          detail: data["detail"] as? String
        )
        if state.status == "done" || state.status == "error" {
          await PMLiveActivities.end(taskId: taskId, state: state, immediate: false)
        } else {
          await PMLiveActivities.update(taskId: taskId, state: state)
        }
      }
      if let client = PMBrainClient.configured(timeout: 20) { await client.refreshSnapshot() }
      PMWidgets.reload()
      completionHandler(.newData)
    }
    return true
  }

  // MARK: Approvals

  private static let handledKey = "pm.handledNotificationResponses"

  /// Marks a notification response as handled; false if it already was (native and JS paths can both see it).
  private static func claim(_ notificationId: String) -> Bool {
    var handled = PM.defaults.stringArray(forKey: handledKey) ?? []
    guard !handled.contains(notificationId) else { return false }
    handled.append(notificationId)
    PM.defaults.set(Array(handled.suffix(50)), forKey: handledKey)
    return true
  }

  /// Entry point for both the native delegate and the JS fallback (`handleApprovalAction`).
  func decide(approvalId: String, approve: Bool, title: String, notificationId: String) {
    guard Self.claim(notificationId) else { return }
    let application = UIApplication.shared
    var backgroundTask: UIBackgroundTaskIdentifier = .invalid
    backgroundTask = application.beginBackgroundTask(withName: "pocketmind.approval") {
      application.endBackgroundTask(backgroundTask)
      backgroundTask = .invalid
    }
    Task {
      var ok = false
      do {
        let client = try PMBrainClient.require(timeout: 20)
        _ = try await client.decide(approvalId: approvalId, approve: approve)
        ok = true
        PMCacheStore.update { snapshot in
          snapshot.approvals.removeAll { $0.id == approvalId }
          snapshot.pendingApprovals = max(0, snapshot.pendingApprovals - 1)
        }
        PMWidgets.reload()
        await Self.notify(title: approve ? "Approved" : "Rejected", body: title, approvalId: approvalId)
      } catch {
        await Self.notify(
          title: "Couldn't \(approve ? "approve" : "reject")",
          body: "\(title) — open PocketMind to try again. (\(error.localizedDescription))",
          approvalId: approvalId
        )
      }
      UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [notificationId])
      onHandled?(approvalId, approve ? "approve" : "reject", ok)
      if backgroundTask != .invalid {
        application.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
      }
    }
  }

  private static func notify(title: String, body: String, approvalId: String) async {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.userInfo = ["kind": "approval", "approvalId": approvalId, "result": true]
    content.interruptionLevel = .passive
    let request = UNNotificationRequest(identifier: "pm-result-\(approvalId)", content: content, trigger: nil)
    try? await UNUserNotificationCenter.current().add(request)
  }
}
