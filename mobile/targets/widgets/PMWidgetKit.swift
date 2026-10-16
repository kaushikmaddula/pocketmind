// Shared bits for every PocketMind widget: the timeline provider, colours and small views.

import SwiftUI
import WidgetKit

enum PMColor {
  static let accent = Color("AccentColor")
  static let surface = Color("PMSurface")
  static let text = Color("PMText")
  static let muted = Color("PMMuted")
  static let danger = Color("PMDanger")
  static let success = Color("PMSuccess")
}

struct PMEntry: TimelineEntry {
  let date: Date
  let snapshot: PMSnapshot
  let connected: Bool
}

/// Reads the shared snapshot, then (when the Brain is connected) refreshes it over the network so widgets stay
/// current even when the app hasn't run. Network work is capped so a slow Brain never blanks a widget.
struct PMProvider: TimelineProvider {
  var refreshesFromBrain = true

  func placeholder(in context: Context) -> PMEntry {
    var sample = PMSnapshot()
    sample.pendingApprovals = 2
    sample.runningTasks = 1
    sample.approvals = [.init(id: "a", title: "Send email to Priya", tool: "gmail_send", risk: "act")]
    sample.tasks = [.init(id: "t", title: "Compare iPhone prices", status: "running", step: "Reading 8 sources", progress: 0.4)]
    sample.briefing = .init(id: "b", date: "Today", summary: "3 meetings today. Rain after 4 pm. Two approvals are waiting.", createdAt: nil)
    return PMEntry(date: Date(), snapshot: sample, connected: true)
  }

  func getSnapshot(in context: Context, completion: @escaping (PMEntry) -> Void) {
    completion(context.isPreview ? placeholder(in: context) : current())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<PMEntry>) -> Void) {
    Task {
      if refreshesFromBrain, let client = PMBrainClient.configured(timeout: 8) {
        await client.refreshSnapshot()
      }
      let entry = current()
      // Busy states refresh sooner; WidgetKit still budgets the actual reloads.
      let busy = entry.snapshot.runningTasks > 0 || entry.snapshot.pendingApprovals > 0
      let next = Date().addingTimeInterval(busy ? 15 * 60 : 60 * 60)
      completion(Timeline(entries: [entry], policy: .after(next)))
    }
  }

  private func current() -> PMEntry {
    PMEntry(date: Date(), snapshot: PMCacheStore.read(), connected: PMBrainConfig.load() != nil)
  }
}

struct PMHeader: View {
  let title: String
  let symbol: String

  var body: some View {
    HStack(spacing: 6) {
      Image(systemName: symbol)
        .font(.caption.weight(.semibold))
        .foregroundStyle(PMColor.accent)
      Text(title)
        .font(.caption.weight(.semibold))
        .foregroundStyle(PMColor.muted)
        .lineLimit(1)
    }
    .accessibilityElement(children: .combine)
  }
}

struct PMNotConnected: View {
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      PMHeader(title: "PocketMind", symbol: "sparkles")
      Spacer(minLength: 0)
      Text("Open PocketMind to connect your Brain.")
        .font(.footnote)
        .foregroundStyle(PMColor.muted)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

extension View {
  /// iOS 17+ container background; uses the target's WidgetBackground colour (light + dark).
  func pmWidgetBackground() -> some View {
    containerBackground(for: .widget) { Color("WidgetBackground") }
  }
}
