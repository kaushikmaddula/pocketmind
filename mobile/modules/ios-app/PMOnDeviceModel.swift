// Apple Foundation Models (iOS 26+) for free, offline, quick jobs: titles, rewrites, short answers.
// Everything degrades to "unavailable" on older iOS, ineligible devices or when Apple Intelligence is off.

import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

enum PMOnDeviceModel {
  struct Options {
    var instructions: String?
    var temperature: Double?
    var maxTokens: Int?
  }

  /// { available, reason } where reason is one of: ok, os_too_old, device_not_eligible,
  /// apple_intelligence_off, model_not_ready, unknown, sdk_missing.
  static func availability() -> [String: Any] {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
      switch SystemLanguageModel.default.availability {
      case .available:
        return ["available": true, "reason": "ok"]
      case .unavailable(let reason):
        let code: String
        switch reason {
        case .deviceNotEligible: code = "device_not_eligible"
        case .appleIntelligenceNotEnabled: code = "apple_intelligence_off"
        case .modelNotReady: code = "model_not_ready"
        @unknown default: code = "unknown"
        }
        return ["available": false, "reason": code]
      @unknown default:
        return ["available": false, "reason": "unknown"]
      }
    }
    return ["available": false, "reason": "os_too_old"]
    #else
    return ["available": false, "reason": "sdk_missing"]
    #endif
  }

  static var isAvailable: Bool { availability()["available"] as? Bool == true }

  static func generate(_ prompt: String, _ options: Options) async throws -> String {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
      let session = LanguageModelSession(instructions: options.instructions)
      let response = try await session.respond(to: prompt, options: generationOptions(options))
      return response.content
    }
    #endif
    throw PMBrainError(code: "model_unavailable", message: "The on-device model isn't available on this iPhone.")
  }

  /// Streams cumulative text snapshots to `onText`. Returns the final text.
  static func stream(_ prompt: String, _ options: Options, onText: @escaping (String) -> Void) async throws -> String {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
      let session = LanguageModelSession(instructions: options.instructions)
      var latest = ""
      for try await snapshot in session.streamResponse(to: prompt, options: generationOptions(options)) {
        try Task.checkCancellation()
        latest = snapshot.content
        onText(latest)
      }
      return latest
    }
    #endif
    throw PMBrainError(code: "model_unavailable", message: "The on-device model isn't available on this iPhone.")
  }

  #if canImport(FoundationModels)
  @available(iOS 26.0, *)
  private static func generationOptions(_ options: Options) -> GenerationOptions {
    GenerationOptions(temperature: options.temperature, maximumResponseTokens: options.maxTokens)
  }
  #endif
}
