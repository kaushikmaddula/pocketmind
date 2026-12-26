// Loads what was shared, then runs the owner's choice:
// - Ask PocketMind → save to the App Group inbox and open the app (pocketmind://share/<id>).
// - Save to Library → post straight to the Brain (URL / note / uploaded file).
// - Make a task → post a task to the Brain with the shared content in the prompt.
// Library/task fall back to the inbox + app when the Brain isn't connected yet.

import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

@MainActor
final class ShareModel: ObservableObject {
  enum Phase: Equatable {
    case loading
    case ready
    case working(String)
    case done(String)
    case failed(String)
  }

  @Published var phase: Phase = .loading
  @Published var note = ""
  @Published private(set) var text: String?
  @Published private(set) var urls: [URL] = []
  @Published private(set) var files: [PMSharedFile] = []
  @Published private(set) var thumbnail: UIImage?

  let payloadId = PMShareInbox.newId()
  let connected = PMBrainConfig.load() != nil

  private let items: [NSExtensionItem]
  private let finish: () -> Void
  private let cancelRequest: () -> Void
  private let openURL: (URL) -> Bool

  init(items: [NSExtensionItem], finish: @escaping () -> Void, cancel: @escaping () -> Void, openURL: @escaping (URL) -> Bool) {
    self.items = items
    self.finish = finish
    cancelRequest = cancel
    self.openURL = openURL
  }

  var isEmpty: Bool { (text ?? "").isEmpty && urls.isEmpty && files.isEmpty }

  var summary: String {
    var parts: [String] = []
    if !urls.isEmpty { parts.append(urls.count == 1 ? (urls[0].host ?? "Link") : "\(urls.count) links") }
    let images = files.filter { $0.mime.hasPrefix("image/") }.count
    let pdfs = files.filter { $0.mime == "application/pdf" }.count
    let others = files.count - images - pdfs
    if images > 0 { parts.append(images == 1 ? "1 image" : "\(images) images") }
    if pdfs > 0 { parts.append(pdfs == 1 ? "1 PDF" : "\(pdfs) PDFs") }
    if others > 0 { parts.append(others == 1 ? "1 file" : "\(others) files") }
    if let text, !text.isEmpty, urls.isEmpty { parts.append("Text") }
    return parts.joined(separator: " · ")
  }

  // MARK: Loading

  func load() async {
    guard let folder = PMShareInbox.folder(for: payloadId) else {
      phase = .failed("PocketMind's shared storage isn't available. Reinstall the app.")
      return
    }
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    PMShareInbox.prune()

    var texts: [String] = []
    for item in items {
      if let content = item.attributedContentText?.string, !content.isEmpty { texts.append(content) }
      for provider in item.attachments ?? [] {
        await load(provider, into: folder, texts: &texts)
      }
    }
    let joined = texts.filter { text in !urls.contains { $0.absoluteString == text } }.joined(separator: "\n\n")
    text = joined.isEmpty ? nil : joined
    phase = isEmpty ? .failed("Nothing PocketMind can use was shared.") : .ready
  }

  private func load(_ provider: NSItemProvider, into folder: URL, texts: inout [String]) async {
    // Files first (PDF, image, other documents), then web URLs, then plain text.
    if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
      if let file = await copyFile(provider, type: .pdf, into: folder) { files.append(file) }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
      if let file = await copyImage(provider, into: folder) { files.append(file) }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
        if url.isFileURL {
          if let file = copy(fileAt: url, into: folder) { files.append(file) }
        } else {
          urls.append(url)
        }
      }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      if let string = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
        // A shared "text" is often just a link.
        if let url = URL(string: string.trimmingCharacters(in: .whitespacesAndNewlines)), url.scheme?.hasPrefix("http") == true {
          urls.append(url)
        } else {
          texts.append(string)
        }
      }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.data.identifier) {
      if let file = await copyFile(provider, type: .data, into: folder) { files.append(file) }
    }
  }

  private func copyFile(_ provider: NSItemProvider, type: UTType, into folder: URL) async -> PMSharedFile? {
    let suggestedName = provider.suggestedName
    return await withCheckedContinuation { continuation in
      _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
        // The system deletes `url` when this handler returns, so copy synchronously here.
        let file = url.flatMap { Self.copySync(fileAt: $0, into: folder, suggestedName: suggestedName) }
        continuation.resume(returning: file)
      }
    }
  }

  private func copyImage(_ provider: NSItemProvider, into folder: URL) async -> PMSharedFile? {
    if let file = await copyFile(provider, type: .image, into: folder) {
      if thumbnail == nil { thumbnail = UIImage(contentsOfFile: folder.appendingPathComponent(file.file).path) }
      return file
    }
    // Screenshots from the markup editor arrive as in-memory UIImages.
    guard let image = try? await provider.loadItem(forTypeIdentifier: UTType.image.identifier) as? UIImage,
          let data = image.jpegData(compressionQuality: 0.85) else { return nil }
    let name = "image-\(files.count + 1).jpg"
    guard (try? data.write(to: folder.appendingPathComponent(name))) != nil else { return nil }
    if thumbnail == nil { thumbnail = image }
    return PMSharedFile(name: name, mime: "image/jpeg", file: name, size: data.count)
  }

  private func copy(fileAt url: URL, into folder: URL) -> PMSharedFile? {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    return Self.copySync(fileAt: url, into: folder, suggestedName: nil)
  }

  nonisolated private static func copySync(fileAt url: URL, into folder: URL, suggestedName: String?) -> PMSharedFile? {
    let ext = url.pathExtension
    var name = url.lastPathComponent
    if let suggestedName, !suggestedName.isEmpty {
      name = suggestedName.hasSuffix(".\(ext)") || ext.isEmpty ? suggestedName : "\(suggestedName).\(ext)"
    }
    let safe = name.replacingOccurrences(of: "/", with: "-")
    let unique = "\(UUID().uuidString.prefix(4))-\(safe)"
    let destination = folder.appendingPathComponent(unique)
    do {
      try FileManager.default.copyItem(at: url, to: destination)
    } catch {
      return nil
    }
    let size = (try? FileManager.default.attributesOfItem(atPath: destination.path)[.size] as? Int) ?? 0
    let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
    return PMSharedFile(name: safe, mime: mime, file: unique, size: size)
  }

  // MARK: Actions

  private func payload(intent: String) -> PMSharedPayload {
    PMSharedPayload(
      id: payloadId,
      createdAt: Date().timeIntervalSince1970 * 1000,
      intent: intent,
      note: note.isEmpty ? nil : note,
      text: text,
      urls: urls.map(\.absoluteString),
      files: files
    )
  }

  /// Hands the payload to the app. The app reads it with `getSharedPayload(id)` and removes it when done.
  func ask(intent: String = "ask") {
    do {
      try PMShareInbox.save(payload(intent: intent))
    } catch {
      phase = .failed("Couldn't hand this to PocketMind: \(error.localizedDescription)")
      return
    }
    if openURL(PMLink.share(payloadId)) {
      finish()
    } else {
      phase = .done("Saved. Open PocketMind to continue.")
    }
  }

  func saveToLibrary() {
    guard let client = PMBrainClient.configured(timeout: 60) else { return ask(intent: "library") }
    phase = .working("Saving to Library…")
    Task {
      do {
        var ids: [String] = []
        for url in urls { ids.append(try await client.addURL(url.absoluteString).id) }
        for file in files { ids.append(try await client.addFile(attachmentId: try await upload(file, client).id).id) }
        let body = [note, text ?? ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
        if !body.isEmpty && (urls.isEmpty && files.isEmpty || text != nil) {
          ids.append(try await client.addNote(title: PMText.title(from: note.isEmpty ? body : note), text: body).id)
        }
        PMShareInbox.remove(payloadId)
        phase = .done(ids.count == 1 ? "Saved to Library" : "Saved \(ids.count) items to Library")
        try? await Task.sleep(nanoseconds: 900_000_000)
        finish()
      } catch {
        phase = .failed(error.localizedDescription)
      }
    }
  }

  func makeTask() {
    guard let client = PMBrainClient.configured(timeout: 60) else { return ask(intent: "task") }
    phase = .working("Creating task…")
    Task {
      do {
        var lines: [String] = [note.isEmpty ? "Look into what I shared and report back." : note]
        if let text { lines.append("Shared text:\n\(text)") }
        if !urls.isEmpty { lines.append("Shared links:\n" + urls.map(\.absoluteString).joined(separator: "\n")) }
        for file in files {
          let attachment = try await upload(file, client)
          lines.append("Shared file: \(file.name) (attachment id \(attachment.id); use read_attachment)")
        }
        let task = try await client.createTask(prompt: lines.joined(separator: "\n\n"), kind: "agent")
        PMCacheStore.update { snapshot in
          snapshot.runningTasks += 1
          snapshot.tasks.insert(.init(id: task.id, title: task.title, status: task.status, step: nil, progress: nil), at: 0)
          snapshot.tasks = Array(snapshot.tasks.prefix(3))
        }
        PMShareInbox.remove(payloadId)
        phase = .done("Task started. PocketMind will notify you.")
        try? await Task.sleep(nanoseconds: 1_100_000_000)
        finish()
      } catch {
        phase = .failed(error.localizedDescription)
      }
    }
  }

  func cancel() {
    PMShareInbox.remove(payloadId)
    cancelRequest()
  }

  func close() {
    if case .done = phase { finish() } else { cancel() }
  }

  private func upload(_ file: PMSharedFile, _ client: PMBrainClient) async throws -> PMAttachment {
    guard let folder = PMShareInbox.folder(for: payloadId) else { throw PMBrainError.notConnected }
    return try await client.upload(fileURL: folder.appendingPathComponent(file.file), mime: file.mime, name: file.name)
  }
}
