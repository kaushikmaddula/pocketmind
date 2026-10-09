import type { ProviderId } from '@/lib/types'
import { ProviderError, parseErrorBody, parseRetryAfter, providerError, stalledError, transportError, type ErrorInfo } from './errors'
import { readSSE, type SSEEvent } from './sse'
import { parseJson } from './util'

export function authHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}`, ...extra }
}

export function jsonHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return authHeaders(apiKey, { 'Content-Type': 'application/json', ...extra })
}

/** Last request time per API origin, so warmUp() can skip connections that are already hot. */
const lastUse = new Map<string, number>()

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

export function touchOrigin(url: string, now = Date.now()): void {
  const origin = originOf(url)
  if (origin) lastUse.set(origin, now)
}

export function lastOriginUse(url: string): number | undefined {
  const origin = originOf(url)
  return origin ? lastUse.get(origin) : undefined
}

export function resetOriginUse(): void {
  lastUse.clear()
}

/**
 * Aborts a streaming request when the provider sends nothing for `idleMs` (each received chunk restarts the
 * countdown). The user's own signal still aborts it. Without `idleMs` it only forwards the user's signal.
 */
export class IdleWatch {
  readonly signal: AbortSignal | undefined
  private readonly ctrl: AbortController | undefined
  private readonly provider: ProviderId
  private readonly idleMs: number
  private readonly parent: AbortSignal | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private stalledErr: ProviderError | undefined

  constructor(provider: ProviderId, signal: AbortSignal | undefined, idleMs: number | undefined) {
    this.provider = provider
    this.parent = signal
    this.idleMs = idleMs && idleMs > 0 && Number.isFinite(idleMs) ? idleMs : 0
    if (!this.idleMs) {
      this.signal = signal
      return
    }
    this.ctrl = new AbortController()
    this.signal = this.ctrl.signal
    if (signal?.aborted) {
      this.ctrl.abort(signal.reason)
      return
    }
    signal?.addEventListener('abort', this.onParentAbort, { once: true })
    this.arm()
  }

  /** The stall error once the countdown ran out. */
  get stall(): ProviderError | undefined {
    return this.stalledErr
  }

  touch(): void {
    if (this.ctrl && !this.ctrl.signal.aborted) this.arm()
  }

  stop(): void {
    clearTimeout(this.timer)
    this.parent?.removeEventListener('abort', this.onParentAbort)
  }

  private arm(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.stalledErr = stalledError(this.provider)
      this.ctrl?.abort(this.stalledErr)
    }, this.idleMs)
  }

  private readonly onParentAbort = () => {
    clearTimeout(this.timer)
    this.ctrl?.abort(this.parent?.reason)
  }
}

/**
 * fetch() with transport failures mapped to ProviderError ('network' / 'aborted'). Does not check status.
 * Credentials are omitted so API calls share the connection pool warmUp() fills.
 */
export async function send(provider: ProviderId, url: string, init: RequestInit, watch?: IdleWatch): Promise<Response> {
  touchOrigin(url)
  try {
    const res = await fetch(url, { credentials: 'omit', ...init, signal: watch ? watch.signal : init.signal })
    watch?.touch()
    return res
  } catch (err) {
    throw watch?.stall ?? transportError(provider, err, init.signal)
  }
}

function retryAfterOf(res: Response): number | undefined {
  const ms = Number(res.headers.get('retry-after-ms'))
  if (Number.isFinite(ms) && ms > 0) return Math.round(ms)
  return parseRetryAfter(res.headers.get('retry-after'))
}

export async function readError(provider: ProviderId, res: Response): Promise<{ error: ProviderError; info: ErrorInfo }> {
  let text = ''
  try {
    text = await res.text()
  } catch {
    // body unavailable; classify by status alone
  }
  const parsed = parseJson(text)
  const info = parseErrorBody(parsed === undefined ? text : parsed)
  return { error: providerError(provider, info, res.status, retryAfterOf(res)), info }
}

export async function request(provider: ProviderId, url: string, init: RequestInit, watch?: IdleWatch): Promise<Response> {
  const res = await send(provider, url, init, watch)
  if (!res.ok) throw (await readError(provider, res)).error
  return res
}

/**
 * SSE events from a streaming response. Only failures reading the body become transport errors
 * ('network' / 'aborted', or the watch's stall error); exceptions thrown by the consumer's loop body propagate untouched.
 */
export async function* streamEvents(provider: ProviderId, res: Response, signal?: AbortSignal, watch?: IdleWatch): AsyncGenerator<SSEEvent> {
  if (!res.body) throw new ProviderError(provider, 'unknown', 'Empty response from the provider', res.status)
  const events = readSSE(res.body, watch ? () => watch.touch() : undefined)
  try {
    for (;;) {
      let next: IteratorResult<SSEEvent>
      try {
        next = await events.next()
      } catch (err) {
        throw watch?.stall ?? transportError(provider, err, signal)
      }
      if (next.done) return
      yield next.value
    }
  } finally {
    await events.return(undefined)
  }
}

export async function requestJson<T>(provider: ProviderId, url: string, init: RequestInit = {}): Promise<T> {
  const res = await request(provider, url, init)
  let text: string
  try {
    text = await res.text()
  } catch (err) {
    throw transportError(provider, err, init.signal)
  }
  const parsed = parseJson(text)
  if (parsed === undefined) throw new ProviderError(provider, 'unknown', 'Unexpected response from the provider', res.status)
  return parsed as T
}
