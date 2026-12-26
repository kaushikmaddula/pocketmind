import Foundation
import AVFoundation
import Speech
import UIKit

/// Mutable session state stays on the main queue. Only the speech request enters the audio tap.
final class PMDictation: @unchecked Sendable {
  typealias Callback = ([String: Any]) -> Void
  private var requestID: String?
  private var callback: Callback?
  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var recognizer: SFSpeechRecognizer?
  private var observers: [NSObjectProtocol] = []
  private var latest = ""
  private var previous: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private var stopping = false

  func begin(_ id: String, emit: @escaping Callback) {
    dispatchPrecondition(condition: .onQueue(.main))
    finish("cancelled")
    requestID = id
    callback = emit
    latest = ""
    stopping = false
    observe(UIApplication.didEnterBackgroundNotification)
    observe(AVAudioSession.interruptionNotification)
    SFSpeechRecognizer.requestAuthorization { [weak self] state in
      DispatchQueue.main.async {
        guard let self, self.requestID == id else { return }
        guard state == .authorized else { self.finish("denied"); return }
        AVAudioApplication.requestRecordPermission { [weak self] granted in
          DispatchQueue.main.async {
            guard let self, self.requestID == id else { return }
            guard granted else { self.finish("denied"); return }
            self.capture(id)
          }
        }
      }
    }
  }

  private func observe(_ name: Notification.Name) {
    observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
      self?.finish("interrupted")
    })
  }

  private func capture(_ id: String, remaining: Int = 20) {
    guard requestID == id else { return }
    // A system permission alert temporarily deactivates the app. Wait for dismissal before capture.
    if UIApplication.shared.applicationState == .inactive, remaining > 0 {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
        self?.capture(id, remaining: remaining - 1)
      }
      return
    }
    guard UIApplication.shared.applicationState == .active else { finish("interrupted"); return }
    observe(UIApplication.willResignActiveNotification)
    let locales = [Locale.current, Locale(identifier: "en-IN"), Locale(identifier: "en-US")]
    guard let service = locales.compactMap({ SFSpeechRecognizer(locale: $0) })
      .first(where: { $0.supportsOnDeviceRecognition && $0.isAvailable }) else { finish("unavailable"); return }
    recognizer = service
    let audio = AVAudioSession.sharedInstance()
    do {
      previous = (audio.category, audio.mode, audio.categoryOptions)
      try audio.setCategory(.record, mode: .measurement, options: [])
      try audio.setActive(true)
      let stream = SFSpeechAudioBufferRecognitionRequest()
      stream.shouldReportPartialResults = true
      stream.requiresOnDeviceRecognition = true
      stream.addsPunctuation = true
      stream.taskHint = .dictation
      stream.contextualStrings = ["PocketMind", "DeepSeek", "OpenRouter", "Exa", "Apify"]
      request = stream
      let recorder = AVAudioEngine()
      let mic = recorder.inputNode
      let format = mic.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else { finish("unavailable"); return }
      mic.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in stream.append(buffer) }
      engine = recorder
      task = service.recognitionTask(with: stream) { [weak self] result, error in
        let text = result?.bestTranscription.formattedString
        let final = result?.isFinal == true
        let failed = error != nil
        DispatchQueue.main.async {
          guard let self, self.requestID == id else { return }
          if let text, !text.isEmpty { self.latest = text }
          if final || failed { self.finish(final || self.stopping ? "done" : "failed") }
          else { self.send("partial") }
        }
      }
      recorder.prepare()
      try recorder.start()
      send("listening")
      DispatchQueue.main.asyncAfter(deadline: .now() + 58) { [weak self] in self?.stop(id, discard: false) }
    } catch { finish("failed") }
  }

  func stop(_ id: String, discard: Bool) {
    guard requestID == id else { return }
    if discard || engine == nil { finish(discard ? "cancelled" : "done"); return }
    stopping = true
    releaseMic()
    request?.endAudio()
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.25) { [weak self] in
      guard self?.requestID == id else { return }
      self?.finish("done")
    }
  }

  private func releaseMic() {
    if let engine {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
      self.engine = nil
    }
    if let previous {
      let audio = AVAudioSession.sharedInstance()
      try? audio.setActive(false, options: .notifyOthersOnDeactivation)
      try? audio.setCategory(previous.0, mode: previous.1, options: previous.2)
      self.previous = nil
    }
  }

  private func send(_ state: String) {
    guard let requestID else { return }
    callback?(["id": requestID, "state": state, "text": latest])
  }

  func finish(_ reason: String) {
    guard requestID != nil else { return }
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
    releaseMic()
    task?.cancel()
    task = nil
    request = nil
    recognizer = nil
    send(reason)
    callback = nil
    requestID = nil
    latest = ""
  }
}
