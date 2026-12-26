// Siri, Shortcuts, Spotlight and the Action button. These run in the app process without opening the UI
// (except the "open" intents in targets/widgets/_shared/PMOpenIntents.swift) and talk to the Brain directly.

import AppIntents
import SwiftUI
import UniformTypeIdentifiers

extension PMBrainError: CustomLocalizedStringResourceConvertible {
  var localizedStringResource: LocalizedStringResource { LocalizedStringResource(stringLiteral: message) }
}

// MARK: - Ask

struct AskPocketMindIntent: AppIntent {
  static let title: LocalizedStringResource = "Ask PocketMind"
  static let description = IntentDescription("Ask your PocketMind a question and get the answer here, without opening the app.")
  static let openAppWhenRun: Bool = false

  @Parameter(title: "Question", requestValueDialog: IntentDialog("What would you like to ask?"))
  var question: String

  static var parameterSummary: some ParameterSummary { Summary("Ask PocketMind \(\.$question)") }

  init() {}
  init(question: String) { self.question = question }

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView {
    let client = try PMBrainClient.require(timeout: 35)
    let answer = try await client.ask(question, effort: "auto", waitSeconds: 25)
    if let id = answer.conversationId {
      PMCacheStore.update { snapshot in
        snapshot.recentChats.removeAll { $0.id == id }
        snapshot.recentChats.insert(.init(id: id, title: PMText.title(from: question), updatedAt: Date().timeIntervalSince1970 * 1000), at: 0)
        snapshot.recentChats = Array(snapshot.recentChats.prefix(4))
      }
    }
    let spoken: String
    if answer.text.isEmpty {
      spoken = "PocketMind is still working on that. Open the app to see the answer."
    } else if answer.finished {
      spoken = PMText.plain(answer.text, limit: 450)
    } else {
      spoken = "Here's the start. Open PocketMind for the rest. " + PMText.plain(answer.text, limit: 300)
    }
    let link = answer.conversationId.map(PMLink.chat) ?? PMLink.newChat(prompt: question)
    return .result(
      value: answer.text,
      dialog: IntentDialog(stringLiteral: spoken),
      view: PMAnswerSnippet(text: PMText.plain(answer.text.isEmpty ? spoken : answer.text, limit: 900), finished: answer.finished, link: link)
    )
  }
}

struct PMAnswerSnippet: View {
  let text: String
  let finished: Bool
  let link: URL

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(text).font(.body).frame(maxWidth: .infinity, alignment: .leading)
      Button(intent: PMOpenLinkIntent(url: link)) {
        Label(finished ? "Open in PocketMind" : "See the full answer", systemImage: "arrow.up.forward.app")
      }
      .accessibilityLabel("Open this chat in PocketMind")
    }
    .padding()
  }
}

// MARK: - Research

enum PMResearchDepth: String, AppEnum {
  case quick, standard, deep

  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Depth"
  static let caseDisplayRepresentations: [PMResearchDepth: DisplayRepresentation] = [
    .quick: "Quick (about 3 sources)",
    .standard: "Standard (about 8 sources)",
    .deep: "Deep (20+ sources)",
  ]
}

struct StartResearchIntent: AppIntent {
  static let title: LocalizedStringResource = "Start research"
  static let description = IntentDescription("PocketMind researches a topic in the background and notifies you when the report is ready.")
  static let openAppWhenRun: Bool = false

  @Parameter(title: "Topic", requestValueDialog: IntentDialog("What should I research?"))
  var topic: String

  @Parameter(title: "Depth", default: .standard)
  var depth: PMResearchDepth

  static var parameterSummary: some ParameterSummary { Summary("Research \(\.$topic) (\(\.$depth))") }

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let client = try PMBrainClient.require()
    let task = try await client.createTask(prompt: topic, kind: "research", depth: depth.rawValue)
    PMCacheStore.update { snapshot in
      snapshot.runningTasks += 1
      snapshot.tasks.insert(.init(id: task.id, title: task.title, status: task.status, step: "Starting", progress: nil), at: 0)
      snapshot.tasks = Array(snapshot.tasks.prefix(3))
    }
    PMWidgets.reload()
    return .result(value: task.id, dialog: "Researching \(task.title). I'll notify you when the report is ready.")
  }
}

// MARK: - Library

struct AddToLibraryIntent: AppIntent {
  static let title: LocalizedStringResource = "Add to PocketMind Library"
  static let description = IntentDescription("Save a link, some text or a file to your PocketMind Library so it can use it later.")
  static let openAppWhenRun: Bool = false

  @Parameter(title: "Link or text", requestValueDialog: IntentDialog("What should I save?"))
  var content: String?

  @Parameter(title: "File", supportedContentTypes: [.pdf, .image, .plainText, .data])
  var file: IntentFile?

  static var parameterSummary: some ParameterSummary { Summary("Add \(\.$content) to the Library") { \.$file } }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let client = try PMBrainClient.require(timeout: 90)
    if let file {
      let name = file.filename
      let mime = file.type?.preferredMIMEType ?? UTType(filenameExtension: (name as NSString).pathExtension)?.preferredMIMEType ?? "application/octet-stream"
      let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + name)
      try file.data.write(to: temp)
      defer { try? FileManager.default.removeItem(at: temp) }
      let attachment = try await client.upload(fileURL: temp, mime: mime, name: name)
      let item = try await client.addFile(attachmentId: attachment.id)
      return .result(dialog: "Saved \(item.title) to your Library.")
    }
    let value = (content ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.isEmpty else { throw PMBrainError(code: "bad_request", message: "There was nothing to save.") }
    if let url = URL(string: value), url.scheme?.hasPrefix("http") == true {
      _ = try await client.addURL(value)
      return .result(dialog: "Saved the link to your Library.")
    }
    _ = try await client.addNote(title: PMText.title(from: value), text: value)
    return .result(dialog: "Saved to your Library.")
  }
}

// MARK: - Briefing

struct TodaysBriefingIntent: AppIntent {
  static let title: LocalizedStringResource = "Today's briefing"
  static let description = IntentDescription("Hear today's PocketMind briefing.")
  static let openAppWhenRun: Bool = false

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView {
    var summary: String?
    var date = "Today"
    if let client = PMBrainClient.configured(timeout: 15), let briefing = try? await client.briefing() {
      summary = PMText.plain(briefing.markdown, limit: 900)
      date = briefing.date
      PMCacheStore.update { $0.briefing = .init(id: briefing.id, date: briefing.date, summary: summary ?? "", createdAt: briefing.createdAt) }
      PMWidgets.reload()
    } else if let cached = PMCacheStore.read().briefing {
      summary = cached.summary
      date = cached.date
    }
    guard let summary, !summary.isEmpty else {
      throw PMBrainError(code: "not_found", message: "There's no briefing yet. Turn on the morning briefing in PocketMind settings.")
    }
    return .result(
      value: summary,
      dialog: IntentDialog(stringLiteral: PMText.plain(summary, limit: 500)),
      view: PMBriefingSnippet(date: date, summary: summary)
    )
  }
}

struct PMBriefingSnippet: View {
  let date: String
  let summary: String

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Label(date, systemImage: "sun.max").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
      Text(summary).font(.body).frame(maxWidth: .infinity, alignment: .leading)
      Button(intent: PMOpenLinkIntent(url: PMLink.briefing)) {
        Label("Open briefing", systemImage: "arrow.up.forward.app")
      }
    }
    .padding()
  }
}

// MARK: - Phrases (Siri, Spotlight, Shortcuts, Action button)

struct PocketMindShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskPocketMindIntent(),
      phrases: ["Ask \(.applicationName)", "Ask \(.applicationName) a question", "Question for \(.applicationName)"],
      shortTitle: "Ask",
      systemImageName: "sparkles"
    )
    AppShortcut(
      intent: PMNewChatIntent(),
      phrases: ["New \(.applicationName) chat", "Start a chat in \(.applicationName)", "Open \(.applicationName)"],
      shortTitle: "New chat",
      systemImageName: "square.and.pencil"
    )
    AppShortcut(
      intent: StartResearchIntent(),
      phrases: ["Start research in \(.applicationName)", "Research with \(.applicationName)"],
      shortTitle: "Research",
      systemImageName: "doc.text.magnifyingglass"
    )
    AppShortcut(
      intent: AddToLibraryIntent(),
      phrases: ["Add to \(.applicationName) library", "Save to \(.applicationName)"],
      shortTitle: "Add to Library",
      systemImageName: "books.vertical"
    )
    AppShortcut(
      intent: TodaysBriefingIntent(),
      phrases: ["\(.applicationName) briefing", "Today's \(.applicationName) briefing", "What's my \(.applicationName) briefing"],
      shortTitle: "Briefing",
      systemImageName: "sun.max"
    )
    AppShortcut(
      intent: PMAskWithCameraIntent(),
      phrases: ["Ask \(.applicationName) with the camera", "Look with \(.applicationName)"],
      shortTitle: "Ask with camera",
      systemImageName: "camera.viewfinder"
    )
  }

  static let shortcutTileColor: ShortcutTileColor = .navy
}
