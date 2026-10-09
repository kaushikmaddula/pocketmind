import { describe, expect, it } from 'vitest'
import {
  ProviderError,
  classifyError,
  parseErrorBody,
  providerError,
  sanitizeMessage,
  toProviderError,
  transportError,
} from '../errors'
import { readError } from '../http'
import { jsonResponse } from './helpers'

const cls = (status: number | undefined, message: string, extra: Record<string, unknown> = {}) =>
  classifyError(status, { message, ...extra })

describe('classifyError', () => {
  it('maps HTTP statuses', () => {
    expect(cls(401, 'No auth credentials found')).toBe('invalid_key')
    expect(cls(403, 'Forbidden')).toBe('invalid_key')
    expect(cls(402, 'Payment required')).toBe('insufficient_credits')
    expect(cls(429, 'Slow down')).toBe('rate_limited')
    expect(cls(404, 'Not found')).toBe('model_unavailable')
    expect(cls(503, 'No available providers')).toBe('model_unavailable')
    expect(cls(400, 'Bad parameter foo')).toBe('bad_request')
    expect(cls(422, 'Invalid field')).toBe('bad_request')
    expect(cls(500, 'Internal error')).toBe('unknown')
  })

  it('detects context-length errors on 400s', () => {
    expect(cls(400, "This model's maximum context length is 128000 tokens. However, you requested 200000 tokens.")).toBe(
      'context_too_long',
    )
    expect(cls(400, 'x', { code: 'context_length_exceeded' })).toBe('context_too_long')
    expect(cls(400, "This model's maximum prompt length is 131072 but the request contains 200000 tokens.")).toBe(
      'context_too_long',
    )
  })

  it('detects moderation, credits and key problems by wording', () => {
    expect(cls(400, 'Your prompt was flagged as potentially violating our usage policy')).toBe('content_filtered')
    expect(cls(403, 'x', { flagged: true })).toBe('content_filtered')
    expect(cls(429, 'You exceeded your current quota, please check your plan', { code: 'insufficient_quota' })).toBe(
      'insufficient_credits',
    )
    expect(cls(403, "Your team doesn't have any credits yet.")).toBe('insufficient_credits')
    expect(cls(400, 'Incorrect API key provided: xa***Ab.')).toBe('invalid_key')
    expect(cls(400, 'The model grok-9 does not exist or your team does not have access to it')).toBe('model_unavailable')
    expect(cls(429, 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests')).toBe(
      'rate_limited',
    )
  })

  it('classifies status-less stream errors by code/message', () => {
    expect(classifyError(undefined, { code: 'rate_limit_exceeded', message: 'Too many' })).toBe('rate_limited')
    expect(classifyError(undefined, { code: 'server_error', message: 'Provider disconnected' })).toBe('unknown')
  })
})

describe('parseErrorBody', () => {
  it('reads OpenAI / OpenRouter shapes', () => {
    expect(parseErrorBody({ error: { message: 'm', type: 't', code: 'c', param: 'p' } })).toMatchObject({
      message: 'm',
      type: 't',
      code: 'c',
      param: 'p',
    })
    expect(parseErrorBody({ error: { code: 402, message: 'More credits are required' } })).toMatchObject({ status: 402 })
  })

  it('reads xAI shape', () => {
    expect(parseErrorBody({ code: 'Client specified an invalid argument', error: 'Incorrect API key' })).toMatchObject({
      message: 'Incorrect API key',
    })
  })

  it('unwraps OpenRouter upstream metadata.raw', () => {
    const info = parseErrorBody({
      error: { code: 400, message: 'Provider returned error', metadata: { raw: '{"error":{"message":"prompt is too long"}}' } },
    })
    expect(info.message).toBe('Provider returned error: prompt is too long')
    expect(classifyError(400, info)).toBe('context_too_long')
  })
})

describe('messages', () => {
  it('include the provider message and never an API key', async () => {
    const key = 'sk-proj-abcdefghijklmnopqrstuvwxyz123456'
    const res = jsonResponse({ error: { message: `Incorrect API key provided: ${key}`, code: 'invalid_api_key' } }, 401)
    const { error } = await readError('openai', res)
    expect(error).toBeInstanceOf(ProviderError)
    expect(error.code).toBe('invalid_key')
    expect(error.status).toBe(401)
    expect(error.message).toContain('OpenAI rejected the API key')
    expect(error.message).toContain('Incorrect API key provided')
    expect(error.message).not.toContain('abcdefghijkl')
  })

  it('redacts masked and raw key shapes', () => {
    expect(sanitizeMessage('bad key xai-AbCdEfGhIjKlMnOp1234 here')).toBe('bad key [key] here')
    expect(sanitizeMessage('Incorrect API key provided: xa***Ab.')).toBe('Incorrect API key provided: [key].')
    expect(sanitizeMessage('key sk-or-v1-0123456789abcdef bad')).toBe('key [key] bad')
    expect(sanitizeMessage('contains secret123456 inline', 'secret123456')).toBe('contains [key] inline')
  })

  it('ignores HTML error pages', async () => {
    const res = new Response('<html>502 Bad Gateway</html>', { status: 502 })
    const { error } = await readError('openrouter', res)
    expect(error.code).toBe('model_unavailable')
    expect(error.message).not.toContain('<html>')
  })

  it('builds from info with status override', () => {
    const e = providerError('xai', { message: 'Too many requests' }, 429)
    expect(e.code).toBe('rate_limited')
    expect(e.provider).toBe('xai')
  })
})

describe('transport errors', () => {
  it('maps fetch TypeError to network and AbortError to aborted', () => {
    expect(transportError('openai', new TypeError('Failed to fetch')).code).toBe('network')
    expect(transportError('openai', new DOMException('The user aborted a request.', 'AbortError')).code).toBe('aborted')
    const ctrl = new AbortController()
    ctrl.abort()
    expect(transportError('openai', new Error('whatever'), ctrl.signal).code).toBe('aborted')
  })

  it('passes ProviderErrors through and wraps the rest as unknown', () => {
    const e = new ProviderError('xai', 'rate_limited', 'x')
    expect(toProviderError('xai', e)).toBe(e)
    expect(toProviderError('xai', new Error('boom')).code).toBe('unknown')
  })
})
