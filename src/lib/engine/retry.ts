/** Base wait before each retry; jittered ±25 %. */
export const RETRY_DELAYS_MS = [600, 1800]
/** A provider asking to wait longer than this isn't worth holding the reply for. */
export const MAX_RETRY_AFTER_MS = 10_000

function retryAfterOf(error: unknown): number | undefined {
  const value = typeof error === 'object' && error !== null ? (error as { retryAfterMs?: unknown }).retryAfterMs : undefined
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Wait before retry number `attempt` (0-based), or null when no retry should happen. */
export function retryDelay(attempt: number, error: unknown, random: () => number = Math.random): number | null {
  const base = RETRY_DELAYS_MS[attempt]
  if (base === undefined) return null
  const after = retryAfterOf(error)
  if (after !== undefined) return after <= MAX_RETRY_AFTER_MS ? after : null
  return Math.round(base * (0.75 + random() * 0.5))
}

function abortError(): Error {
  const err = new Error('Stopped')
  err.name = 'AbortError'
  return err
}

/** Resolves after `ms`; rejects with an AbortError as soon as `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface RetryOptions {
  signal?: AbortSignal
  /** true once any output arrived: a failure after that is never retried (the partial reply is kept instead) */
  received(): boolean
  isRetryable(error: unknown): boolean
  /** extra gate checked before each retry (e.g. the app is visible) */
  canRetry?(): boolean
  onRetry?(attempt: number, delayMs: number, error: unknown): void
  random?: () => number
}

/** Runs `attempt` and retries it (up to RETRY_DELAYS_MS.length times) while it fails before producing anything. */
export async function withRetry<T>(attempt: () => Promise<T>, opts: RetryOptions): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt()
    } catch (err) {
      if (opts.signal?.aborted || opts.received() || !opts.isRetryable(err) || opts.canRetry?.() === false) throw err
      const delay = retryDelay(n, err, opts.random)
      if (delay === null) throw err
      opts.onRetry?.(n + 1, delay, err)
      await sleep(delay, opts.signal)
    }
  }
}
