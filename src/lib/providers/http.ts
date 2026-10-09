import type { ProviderId } from '@/lib/types'
import { ProviderError, parseErrorBody, providerError, transportError, type ErrorInfo } from './errors'
import { readSSE, type SSEEvent } from './sse'
import { parseJson } from './util'

export function authHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}`, ...extra }
}

export function jsonHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return authHeaders(apiKey, { 'Content-Type': 'application/json', ...extra })
}

/** fetch() with transport failures mapped to ProviderError ('network' / 'aborted'). Does not check status. */
export async function send(provider: ProviderId, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (err) {
    throw transportError(provider, err, init.signal)
  }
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
  return { error: providerError(provider, info, res.status), info }
}

export async function request(provider: ProviderId, url: string, init: RequestInit): Promise<Response> {
  const res = await send(provider, url, init)
  if (!res.ok) throw (await readError(provider, res)).error
  return res
}

/**
 * SSE events from a streaming response. Only failures reading the body become transport errors
 * ('network' / 'aborted'); exceptions thrown by the consumer's loop body propagate untouched.
 */
export async function* streamEvents(provider: ProviderId, res: Response, signal?: AbortSignal): AsyncGenerator<SSEEvent> {
  if (!res.body) throw new ProviderError(provider, 'unknown', 'Empty response from the provider', res.status)
  const events = readSSE(res.body)
  try {
    for (;;) {
      let next: IteratorResult<SSEEvent>
      try {
        next = await events.next()
      } catch (err) {
        throw transportError(provider, err, signal)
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
