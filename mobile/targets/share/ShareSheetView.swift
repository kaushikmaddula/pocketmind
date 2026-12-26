// The compact share sheet. System colours + the PocketMind accent, so it follows light/dark mode.
// Visual polish waits for the owner's reference images; this keeps to the v1 design language.

import SwiftUI

struct ShareSheetView: View {
  @ObservedObject var model: ShareModel
  @FocusState private var noteFocused: Bool

  var body: some View {
    NavigationStack {
      content
        .navigationTitle("PocketMind")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(isDone ? "Done" : "Cancel") { model.close() }
              .accessibilityLabel(isDone ? "Done" : "Cancel sharing")
          }
        }
    }
  }

  private var isDone: Bool {
    if case .done = model.phase { return true }
    return false
  }

  @ViewBuilder
  private var content: some View {
    switch model.phase {
    case .loading:
      ProgressView("Reading what you shared…").frame(maxWidth: .infinity, maxHeight: .infinity)
    case .working(let label):
      ProgressView(label).frame(maxWidth: .infinity, maxHeight: .infinity)
    case .done(let message):
      status(symbol: "checkmark.circle.fill", tint: .green, message: message)
    case .failed(let message):
      VStack(spacing: 16) {
        status(symbol: "exclamationmark.triangle.fill", tint: .orange, message: message)
        if !model.isEmpty {
          Button("Open in PocketMind instead") { model.ask() }
            .buttonStyle(.bordered)
        }
      }
      .padding()
    case .ready:
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          preview
          TextField("Add a note or question (optional)", text: $model.note, axis: .vertical)
            .lineLimit(1...4)
            .focused($noteFocused)
            .padding(12)
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .accessibilityLabel("Note or question")
          VStack(spacing: 10) {
            action("Ask PocketMind", symbol: "sparkles", primary: true) { model.ask() }
            action("Save to Library", symbol: "books.vertical") { model.saveToLibrary() }
            action("Make a task", symbol: "checklist") { model.makeTask() }
          }
          if !model.connected {
            Text("Library and tasks open the app until PocketMind is connected to your Brain.")
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
        .padding(16)
      }
    }
  }

  private var preview: some View {
    HStack(alignment: .top, spacing: 12) {
      if let thumbnail = model.thumbnail {
        Image(uiImage: thumbnail)
          .resizable()
          .scaledToFill()
          .frame(width: 56, height: 56)
          .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
          .accessibilityHidden(true)
      } else {
        Image(systemName: model.urls.isEmpty ? (model.files.isEmpty ? "text.alignleft" : "doc") : "link")
          .font(.title2)
          .foregroundStyle(Color.accentColor)
          .frame(width: 56, height: 56)
          .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
          .accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 4) {
        Text(model.summary).font(.subheadline.weight(.semibold))
        if let url = model.urls.first {
          Text(url.absoluteString).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
        } else if let text = model.text {
          Text(text).font(.footnote).foregroundStyle(.secondary).lineLimit(3)
        } else if let file = model.files.first {
          Text(file.name).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
        }
      }
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }

  private func action(_ title: String, symbol: String, primary: Bool = false, run: @escaping () -> Void) -> some View {
    Button(action: run) {
      Label(title, systemImage: symbol)
        .font(.body.weight(.semibold))
        .frame(maxWidth: .infinity, minHeight: 30)
    }
    .buttonStyle(.borderedProminent)
    .tint(primary ? Color.accentColor : Color(.tertiarySystemFill))
    .foregroundStyle(primary ? Color(.systemBackground) : Color.primary)
    .controlSize(.large)
    .accessibilityLabel(title)
  }

  private func status(symbol: String, tint: Color, message: String) -> some View {
    VStack(spacing: 12) {
      Image(systemName: symbol).font(.system(size: 44)).foregroundStyle(tint).accessibilityHidden(true)
      Text(message).font(.headline).multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding()
  }
}
