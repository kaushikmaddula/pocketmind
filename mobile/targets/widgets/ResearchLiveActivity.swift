// Live Activity for a running deep-research task: Lock Screen banner + Dynamic Island.

import ActivityKit
import SwiftUI
import WidgetKit

struct ResearchLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ResearchActivityAttributes.self) { context in
      ResearchBanner(attributes: context.attributes, state: context.state)
        .padding(16)
        .activityBackgroundTint(Color("$widgetBackground"))
        .activitySystemActionForegroundColor(PMColor.text)
        .widgetURL(PMLink.task(context.attributes.taskId))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Image(systemName: symbol(for: context.state.status))
            .foregroundStyle(PMColor.accent)
            .font(.title3)
            .accessibilityHidden(true)
        }
        DynamicIslandExpandedRegion(.trailing) {
          if let progress = context.state.progress {
            Text(progress, format: .percent.precision(.fractionLength(0)))
              .font(.headline.monospacedDigit())
          }
        }
        DynamicIslandExpandedRegion(.center) {
          Text(context.attributes.title).font(.headline).lineLimit(1)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 6) {
            Text(context.state.detail ?? context.state.step).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            progressBar(context.state)
          }
        }
      } compactLeading: {
        Image(systemName: symbol(for: context.state.status)).foregroundStyle(PMColor.accent)
      } compactTrailing: {
        if let progress = context.state.progress {
          Text(progress, format: .percent.precision(.fractionLength(0))).font(.caption2.monospacedDigit())
        } else {
          ProgressView().progressViewStyle(.circular).tint(PMColor.accent)
        }
      } minimal: {
        Image(systemName: symbol(for: context.state.status)).foregroundStyle(PMColor.accent)
      }
      .widgetURL(PMLink.task(context.attributes.taskId))
      .keylineTint(PMColor.accent)
    }
  }
}

private func symbol(for status: String) -> String {
  switch status {
  case "done": return "checkmark.circle.fill"
  case "error": return "exclamationmark.triangle.fill"
  case "waiting": return "hand.raised.fill"
  default: return "doc.text.magnifyingglass"
  }
}

@ViewBuilder
private func progressBar(_ state: ResearchActivityAttributes.ContentState) -> some View {
  if let progress = state.progress {
    ProgressView(value: min(max(progress, 0), 1)).tint(PMColor.accent)
  } else if state.status == "running" {
    ProgressView().progressViewStyle(.linear).tint(PMColor.accent)
  }
}

struct ResearchBanner: View {
  let attributes: ResearchActivityAttributes
  let state: ResearchActivityAttributes.ContentState

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        Image(systemName: symbol(for: state.status)).foregroundStyle(PMColor.accent)
        Text(state.status == "done" ? "Research ready" : state.status == "error" ? "Research stopped" : "Researching")
          .font(.caption.weight(.semibold))
          .foregroundStyle(PMColor.muted)
        Spacer()
        if let progress = state.progress {
          Text(progress, format: .percent.precision(.fractionLength(0)))
            .font(.caption.monospacedDigit())
            .foregroundStyle(PMColor.muted)
        }
      }
      Text(attributes.title).font(.headline).foregroundStyle(PMColor.text).lineLimit(1)
      Text(state.detail ?? state.step).font(.subheadline).foregroundStyle(PMColor.muted).lineLimit(2)
      progressBar(state)
    }
    .accessibilityElement(children: .combine)
  }
}
