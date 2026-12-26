// Briefing — today's morning briefing summary (medium/large). Tap → briefing screen.

import SwiftUI
import WidgetKit

struct BriefingWidget: Widget {
  let kind = "Briefing"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: PMProvider()) { entry in
      BriefingView(entry: entry)
    }
    .configurationDisplayName("Briefing")
    .description("Today's PocketMind briefing at a glance.")
    .supportedFamilies([.systemMedium, .systemLarge])
  }
}

struct BriefingView: View {
  @Environment(\.widgetFamily) private var family
  let entry: PMEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        PMHeader(title: "Briefing", symbol: "sun.max")
        Spacer()
        if let date = entry.snapshot.briefing?.date {
          Text(date).font(.caption).foregroundStyle(PMColor.muted)
        }
      }
      if let briefing = entry.snapshot.briefing {
        Text(briefing.summary)
          .font(family == .systemLarge ? .callout : .footnote)
          .foregroundStyle(PMColor.text)
          .lineLimit(family == .systemLarge ? 14 : 5)
          .frame(maxWidth: .infinity, alignment: .leading)
      } else {
        Spacer(minLength: 0)
        Text(entry.connected ? "No briefing yet today. Turn it on in PocketMind settings." : "Open PocketMind to connect your Brain.")
          .font(.footnote)
          .foregroundStyle(PMColor.muted)
      }
      Spacer(minLength: 0)
      if family == .systemLarge, entry.snapshot.pendingApprovals + entry.snapshot.runningTasks > 0 {
        Text("\(entry.snapshot.pendingApprovals) to approve · \(entry.snapshot.runningTasks) running")
          .font(.caption)
          .foregroundStyle(PMColor.accent)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(PMLink.briefing)
    .pmWidgetBackground()
  }
}
