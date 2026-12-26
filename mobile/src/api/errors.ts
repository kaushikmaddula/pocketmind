import type { ErrorCode } from '@shared/protocol'

/** Client-side codes on top of the protocol's ErrorCode. */
export type ClientErrorCode = ErrorCode | 'network' | 'offline' | 'aborted'

/** Every failure from the API client is a BrainError, so screens can switch on `code`. */
export class BrainError extends Error {
  readonly code: ClientErrorCode
  readonly status: number

  constructor(code: ClientErrorCode, message: string, status = 0) {
    super(message)
    this.name = 'BrainError'
    this.code = code
    this.status = status
  }

  /** worth retrying later (connection trouble, rate limit, provider hiccup) */
  get retryable(): boolean {
    return this.code === 'network' || this.code === 'offline' || this.code === 'rate_limited' || this.code === 'provider_error'
  }
}

export function toBrainError(err: unknown): BrainError {
  if (err instanceof BrainError) return err
  if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) return new BrainError('aborted', 'Stopped')
  const message = err instanceof Error ? err.message : String(err)
  return new BrainError('network', message || "Couldn't reach your Brain")
}

/** Short, human copy for an error (v1 tone: what happened + what to do). */
export function errorCopy(err: unknown): string {
  const e = toBrainError(err)
  switch (e.code) {
    case 'unauthorized':
      return 'Your Brain rejected the token. Check it in Settings → Brain connection.'
    case 'network':
      return "Couldn't reach your Brain. Check your connection and try again."
    case 'offline':
      return "You're offline. This will be sent when you're back online."
    case 'rate_limited':
      return 'Too many requests right now. Wait a moment and try again.'
    case 'budget_exceeded':
      return 'Your spending cap was reached. Raise it in Settings → Budget.'
    case 'provider_error':
      if (/OpenRouter rejected|OPENROUTER_API_KEY/.test(e.message)) return 'The Brain needs a working OpenRouter key. You can still use Find sources for direct Exa search.'
      return e.message
    case 'model_unavailable':
      return "That model isn't available right now. Try another one."
    case 'context_too_long':
      return 'This chat is too long for the model. Start a new chat or pick a model with a bigger context.'
    case 'not_found':
      return "That doesn't exist any more."
    case 'aborted':
      return 'Stopped.'
    default:
      return e.message || 'Something went wrong.'
  }
}
