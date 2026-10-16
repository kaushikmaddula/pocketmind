// Quick Ask — small: one tap opens a new chat. Medium: plus up to three prefilled prompts.
// Lock screen: circular "Ask" button.

import SwiftUI
import WidgetKit

struct QuickAskWidget: Widget {
  let kind = "QuickAsk"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: PMProvider(refreshesFromBrain: false)) { entry in
      QuickAskView(entry: entry)
    }
    .configurationDisplayName("Quick Ask")
    .description("Start a new PocketMind chat in one tap.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular])
  }
}

struct QuickAskView: View {
  @Environment(\.widgetFamily) private var family
  let entry: PMEntry

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "sparkles")
          .font(.title2.weight(.semibold))
      }
      .widgetURL(PMLink.newChat())
      .accessibilityLabel("Ask PocketMind")
      .containerBackground(for: .widget) { Color.clear }
    case .systemMedium:
      HStack(alignment: .top, spacing: 12) {
        askButton
        VStack(alignment: .leading, spacing: 6) {
          ForEach(Array(entry.snapshot.promptsOrDefault.prefix(3).enumerated()), id: \.offset) { _, prompt in
            Link(destination: PMLink.newChat(prompt: prompt)) {
              Text(prompt)
                .font(.footnote)
                .foregroundStyle(PMColor.text)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(PMColor.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .accessibilityLabel("Ask: \(prompt)")
          }
        }
      }
      .pmWidgetBackground()
    default:
      askButton
        .widgetURL(PMLink.newChat())
        .pmWidgetBackground()
    }
  }

  private var askButton: some View {
    VStack(alignment: .leading, spacing: 0) {
      Image(systemName: "sparkles")
        .font(.title2.weight(.semibold))
        .foregroundStyle(PMColor.accent)
      Spacer(minLength: 8)
      Text("Ask")
        .font(.title3.weight(.semibold))
        .foregroundStyle(PMColor.text)
      Text("PocketMind")
        .font(.caption)
        .foregroundStyle(PMColor.muted)
    }
    .frame(maxWidth: family == .systemMedium ? 110 : .infinity, maxHeight: .infinity, alignment: .topLeading)
    .overlay { if family == .systemMedium { Link(destination: PMLink.newChat()) { Color.clear } } }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Ask PocketMind")
    .accessibilityAddTraits(.isButton)
  }
}
