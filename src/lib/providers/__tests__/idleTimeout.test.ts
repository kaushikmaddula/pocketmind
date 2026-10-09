import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isRetryableError, streamChat } from '../index'
import type { ChatRequest } from '../types'
import { mockFetch, model } from './helpers'

const encoder = new TextEncoder()

/** A streaming body that sends `timed` chunks at the given ms offsets and errors with the abort reason when aborted. */
function timedStream(init: RequestInit, timed: [number, string][], closeAt?: number): Response {
  const later = (at: number, run: () => void) =>
    setTimeout(() => {
      try {
        run()
      } catch {
        // the consumer already cancelled the stream
      }
    }, at)
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const [at, chunk] of timed) later(at, () => c.enqueue(encoder.encode(chunk)))
      if (closeAt !== undefined) later(closeAt, () => c.close())
      init.signal?.addEventListener('abort', () => c.error(init.signal?.reason))
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

const delta = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('idleTimeoutMs', () => {
  const base = (extra: Partial<ChatRequest> = {}): ChatRequest => ({
    model: model({ provider: 'openrouter', id: 'a/b' }),
    apiKey: 'k',
    messages: [{ role: 'user', content: 'x' }],
    idleTimeoutMs: 1000,
    ...extra,
  })

  it('aborts a stream that goes quiet with a retryable stalled network error', async () => {
    let fetchSignal: AbortSignal | undefined
    mockFetch((_url, init) => {
      fetchSignal = init.signal ?? undefined
      return timedStream(init, [[0, delta('Hel')]])
    })
    let text = ''
    const p = streamChat(base(), { onText: (d) => (text += d) }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(999)
    expect(fetchSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    const e = await p
    expect(text).toBe('Hel')
    expect(fetchSignal?.aborted).toBe(true)
    expect(e).toMatchObject({ code: 'network', stalled: true, message: 'The provider stopped responding.', provider: 'openrouter' })
    expect(isRetryableError(e)).toBe(true)
  })

  it('restarts the countdown on every chunk, keepalive comments included', async () => {
    mockFetch((_url, init) =>
      timedStream(init, [[600, ': OPENROUTER PROCESSING\n\n'], [1200, ': OPENROUTER PROCESSING\n\n'], [1800, delta('ok')], [2600, 'data: [DONE]\n\n']], 2700),
    )
    let text = ''
    const p = streamChat(base(), { onText: (d) => (text += d) })
    await vi.advanceTimersByTimeAsync(3000)
    await expect(p).resolves.toEqual({})
    expect(text).toBe('ok')
  })

  it('also covers waiting for the response headers', async () => {
    mockFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        }),
    )
    const p = streamChat(base({ model: model({ provider: 'openai', id: 'gpt-4o-mini' }) }), { onText() {} }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(1001)
    expect(await p).toMatchObject({ code: 'network', stalled: true, provider: 'openai' })
  })

  it('still reports a user stop as aborted', async () => {
    const ctrl = new AbortController()
    mockFetch((_url, init) => timedStream(init, [[0, delta('Hi')]]))
    const p = streamChat(base({ signal: ctrl.signal }), { onText() {} }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(500)
    ctrl.abort()
    await vi.advanceTimersByTimeAsync(0)
    const e = await p
    expect(e).toMatchObject({ code: 'aborted' })
    expect(isRetryableError(e)).toBe(false)
  })

  it('leaves streams without idleTimeoutMs alone', async () => {
    mockFetch((_url, init) => timedStream(init, [[0, delta('slow')], [5000, 'data: [DONE]\n\n']], 5001))
    let text = ''
    const p = streamChat(base({ idleTimeoutMs: undefined }), { onText: (d) => (text += d) })
    await vi.advanceTimersByTimeAsync(6000)
    await expect(p).resolves.toEqual({})
    expect(text).toBe('slow')
  })

  it('applies to the Responses API too (xAI)', async () => {
    mockFetch((_url, init) => timedStream(init, [[0, `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Hey' })}\n\n`]]))
    const p = streamChat(base({ model: model({ provider: 'xai', id: 'grok-4.3' }) }), { onText() {} }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(1001)
    expect(await p).toMatchObject({ code: 'network', stalled: true, provider: 'xai' })
  })
})
