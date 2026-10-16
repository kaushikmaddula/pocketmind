// Tasks & Approvals — counts plus the latest items. Tap → inbox (or the item itself on medium).
// Lock screen: rectangular summary, inline line, circular count.

import SwiftUI
import WidgetKit

struct InboxWidget: Widget {
  let kind = "Inbox"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: PMProvider()) { entry in
      InboxView(entry: entry)
    }
    .configurationDisplayName("Tasks & Approvals")
    .description("What PocketMind is working on and what needs your OK.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
  }
}

struct InboxView: View {
  @Environment(\.widgetFamily) private var family
  let entry: PMEntry

  private var s: PMSnapshot { entry.snapshot }

  private var summary: String {
    var parts: [String] = []
    if s.pendingApprovals > 0 { parts.append("\(s.pendingApprovals) to approve") }
    if s.runningTasks > 0 { parts.append("\(s.runningTasks) running") }
    return parts.isEmpty ? "All clear" : parts.joined(separator: " · ")
  }

  var body: some View {
    switch family {
    case .accessoryInline:
      Label(summary, systemImage: "checkmark.shield")
        .widgetURL(PMLink.inbox)
        .containerBackground(for: .widget) { Color.clear }
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Image(systemName: "checkmark.shield").font(.caption)
          Text("\(s.pendingApprovals + s.runningTasks)").font(.title3.weight(.bold))
        }
      }
      .widgetURL(PMLink.inbox)
      .accessibilityLabel(summary)
      .containerBackground(for: .widget) { Color.clear }
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        Text("PocketMind").font(.caption2.weight(.semibold)).widgetAccentable()
        Text(summary).font(.headline).lineLimit(1)
        if let first = s.approvals.first?.title ?? s.tasks.first?.title {
          Text(first).font(.caption).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .widgetURL(PMLink.inbox)
      .containerBackground(for: .widget) { Color.clear }
    case .systemMedium:
      medium.widgetURL(PMLink.inbox).pmWidgetBackground()
    default:
      small.widgetURL(PMLink.inbox).pmWidgetBackground()
    }
  }

  private var small: some View {
    VStack(alignment: .leading, spacing: 6) {
      PMHeader(title: "Inbox", symbol: "tray")
      Spacer(minLength: 0)
      if !entry.connected && s.updatedAt == 0 {
        Text("Open PocketMind to connect.").font(.footnote).foregroundStyle(PMColor.muted)
      } else {
        count(s.pendingApprovals, "to approve", symbol: "checkmark.shield", tint: s.pendingApprovals > 0 ? PMColor.accent : PMColor.muted)
        count(s.runningTasks, "running", symbol: "bolt", tint: PMColor.muted)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private var medium: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        PMHeader(title: "Tasks & Approvals", symbol: "tray")
        Spacer()
        Text(summary).font(.caption).foregroundStyle(PMColor.muted)
      }
      if s.approvals.isEmpty && s.tasks.isEmpty {
        Spacer(minLength: 0)
        Text(entry.connected ? "Nothing waiting. Ask PocketMind to research something." : "Open PocketMind to connect your Brain.")
          .font(.footnote).foregroundStyle(PMColor.muted)
        Spacer(minLength: 0)
      } else {
        ForEach(s.approvals.prefix(2)) { approval in
          Link(destination: PMLink.approval(approval.id)) {
            row(symbol: "checkmark.shield", tint: PMColor.accent, title: approval.title, detail: "Needs your OK")
          }
        }
        ForEach(s.tasks.prefix(max(0, 3 - min(2, s.approvals.count)))) { task in
          Link(destination: PMLink.task(task.id)) {
            row(symbol: "bolt", tint: PMColor.muted, title: task.title, detail: task.step ?? task.status.capitalized)
          }
        }
        Spacer(minLength: 0)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private func count(_ value: Int, _ label: String, symbol: String, tint: Color) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      Text("\(value)").font(.title.weight(.semibold)).foregroundStyle(PMColor.text)
      Text(label).font(.caption).foregroundStyle(tint)
    }
    .accessibilityElement(children: .combine)
  }

  private func row(symbol: String, tint: Color, title: String, detail: String) -> some View {
    HStack(spacing: 8) {
      Image(systemName: symbol).font(.caption).foregroundStyle(tint).frame(width: 16)
      VStack(alignment: .leading, spacing: 0) {
        Text(title).font(.footnote.weight(.medium)).foregroundStyle(PMColor.text).lineLimit(1)
        Text(detail).font(.caption2).foregroundStyle(PMColor.muted).lineLimit(1)
      }
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }
}
