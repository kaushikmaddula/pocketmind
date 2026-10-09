export interface ErrorCopy {
  text: string
  /** show an "Open Settings" action */
  openSettings: boolean
}

/** Not a ProviderErrorCode: set by the chat pipeline when the provider key is gone. */
export const MISSING_KEY_CODE = 'missing_key'

export function errorCopy(code: string | undefined, providerName: string, fallback?: string): ErrorCopy {
  switch (code) {
    case 'invalid_key':
      return { text: `Your ${providerName} key was rejected.`, openSettings: true }
    case 'insufficient_credits':
      return { text: `You're out of credits on ${providerName}.`, openSettings: true }
    case MISSING_KEY_CODE:
      return { text: `Add your ${providerName} key in Settings to use this model.`, openSettings: true }
    case 'rate_limited':
      return { text: 'Rate limited — wait a moment, then retry.', openSettings: false }
    case 'model_unavailable':
      return { text: "This model isn't available right now. Try another.", openSettings: false }
    case 'context_too_long':
      return {
        text: 'This chat is too long for this model. Start a new chat or choose a model with a larger context.',
        openSettings: false,
      }
    case 'content_filtered':
      return { text: `${providerName} blocked this reply with its content filter. Try rephrasing.`, openSettings: false }
    case 'network':
      return { text: 'Network error — check your connection.', openSettings: false }
    default:
      return { text: fallback?.trim() || 'Something went wrong. Try again.', openSettings: false }
  }
}
