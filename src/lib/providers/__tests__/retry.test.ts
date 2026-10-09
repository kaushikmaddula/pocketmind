import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseRetryAfter, providerError, retryHintMs, stalledError } from '../errors'
import { readError } from '../http'
import { ProviderError, isRetryableError, streamChat } from '../index'
import { jsonResponse, mockFetch, model, sseData, sseResponse } from './helpers'

afterEach(() => {
  vi.unstubAllGlobals()
})

const err = (status: number | undefined, message: string, extra: Record<string, unknown> = {}) =>
  providerError('openrouter', { message, ...extra }, status)

describe('isRetryableError', () => {
  it('retries rate limits, 408/425/5xx/529, overload and network drops', () => {
    expect(isRetryableError(err(429, 'Too many requests'))).toBe(true)
    for (const status of [408, 425, 500, 502, 503, 504, 529]) expect(isRetryableError(err(status, 'x'))).toBe(true)
    expect(isRetryableError(err(undefined, 'Overloaded', { type: 'overloaded_error' }))).toBe(true)
    expect(isRetryableError(err(undefined, 'The model failed to generate a response.', { code: 'server_error' }))).toBe(true)
    expect(isRetryableError(new ProviderError('openai', 'network', 'Network error'))).toBe(true)
    expect(isRetryableError(stalledError('xai'))).toBe(true)
  })

  it('never retries auth, credits, bad requests, context, content filter, missing models or aborts', () => {
    expect(isRetryableError(err(401, 'No auth credentials found'))).toBe(false)
    expect(isRetryableError(err(402, 'Payment required'))).toBe(false)
    expect(isRetryableError(err(429, 'You exceeded your current quota', { code: 'insufficient_quota' }))).toBe(false)
    expect(isRetryableError(err(400, 'Bad parameter foo'))).toBe(false)
    expect(isRetryableError(err(400, 'prompt is too long'))).toBe(false)
    expect(isRetryableError(err(400, 'flagged by moderation'))).toBe(false)
    expect(isRetryableError(err(404, 'No endpoints found for x/y'))).toBe(false)
    expect(isRetryableError(new ProviderError('openai', 'aborted', 'Stopped'))).toBe(false)
    expect(isRetryableError(err(undefined, 'cannot read properties of undefined'))).toBe(false)
    expect(isRetryableError(new TypeError('boom'))).toBe(false)
    expect(isRetryableError(undefined)).toBe(false)
  })

  it('does not retry daily quotas', () => {
    expect(isRetryableError(err(429, 'Rate limit exceeded: free-models-per-day. Add 10 credits'))).toBe(false)
  })
})

describe('Retry-After', () => {
  it('parses seconds and HTTP dates', () => {
    const now = Date.parse('Fri, 09 Oct 2026 10:00:00 GMT')
    expect(parseRetryAfter('120', now)).toBe(120_000)
    expect(parseRetryAfter(' 1.5 ', now)).toBe(1500)
    expect(parseRetryAfter('Fri, 09 Oct 2026 10:00:30 GMT', now)).toBe(30_000)
    expect(parseRetryAfter('Fri, 09 Oct 2026 09:59:00 GMT', now)).toBe(0)
    expect(parseRetryAfter('soon', now)).toBeUndefined()
    expect(parseRetryAfter(null, now)).toBeUndefined()
  })

  it('reads "try again in" hints from messages', () => {
    expect(retryHintMs('Rate limit reached for gpt-5 on tokens per min. Please try again in 6.048s.')).toBe(6048)
    expect(retryHintMs('Please try again in 1m20.5s')).toBe(80_500)
    expect(retryHintMs('try again in 250ms')).toBe(250)
    expect(retryHintMs('Please retry after 30 seconds')).toBe(30_000)
    expect(retryHintMs('Please try again later')).toBeUndefined()
  })

  it('fills retryAfterMs from headers, preferring retry-after-ms', async () => {
    const res = (headers: Record<string, string>) =>
      new Response(JSON.stringify({ error: { message: 'Slow down' } }), { status: 429, headers })
    expect((await readError('xai', res({ 'Retry-After': '7' }))).error).toMatchObject({ code: 'rate_limited', retryAfterMs: 7000 })
    expect((await readError('openai', res({ 'retry-after-ms': '850', 'Retry-After': '1' }))).error.retryAfterMs).toBe(850)
    expect((await readError('openai', res({}))).error.retryAfterMs).toBeUndefined()
  })

  it('falls back to the body hint when the header is hidden by CORS', async () => {
    mockFetch(() => jsonResponse({ error: { message: 'Rate limit reached. Please try again in 2s.', code: 'rate_limit_exceeded' } }, 429))
    const e = await streamChat({ model: model({ provider: 'openai', id: 'gpt-4o-mini' }), apiKey: 'sk-x', messages: [{ role: 'user', content: 'x' }] }, { onText() {} }).catch(
      (x: unknown) => x,
    )
    expect(e).toMatchObject({ code: 'rate_limited', retryAfterMs: 2000 })
    expect(isRetryableError(e)).toBe(true)
  })

  it('marks mid-stream upstream failures by their embedded status', async () => {
    mockFetch(() => sseResponse(sseData([{ error: { code: 502, message: 'Provider returned error' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] }])))
    const e = await streamChat({ model: model({ provider: 'openrouter', id: 'a/b' }), apiKey: 'k', messages: [{ role: 'user', content: 'x' }] }, { onText() {} }).catch(
      (x: unknown) => x,
    )
    expect(e).toMatchObject({ status: 502 })
    expect(isRetryableError(e)).toBe(true)
  })
})
