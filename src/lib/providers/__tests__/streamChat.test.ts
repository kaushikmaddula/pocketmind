import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProviderError, completeText, getOpenRouterCredits, listModels, streamChat, validateKey } from '../index'
import type { ChatRequest, StreamCallbacks } from '../types'
import { jsonResponse, mockFetch, model, sseData, sseResponse } from './helpers'

afterEach(() => {
  vi.unstubAllGlobals()
})

function collector() {
  const out = { text: '', reasoning: '', images: [] as { mimeType: string; blob: Blob }[] }
  const cb: StreamCallbacks = {
    onText: (d) => {
      out.text += d
    },
    onReasoning: (d) => {
      out.reasoning += d
    },
    onImage: (img) => {
      out.images.push(img)
    },
  }
  return { out, cb }
}

const PNG_B64 = 'iVBORw0KGgo='

describe('streamChat: OpenRouter', () => {
  const m = model({
    provider: 'openrouter',
    id: 'google/gemini-2.5-flash-image',
    outputModalities: ['image', 'text'],
    supportsReasoning: true,
    pricing: { inputPerMTok: 1, outputPerMTok: 1 },
  })

  it('streams text, reasoning, images and provider-reported cost', async () => {
    const calls = mockFetch(() =>
      sseResponse([
        ': OPENROUTER PROCESSING\n\n',
        ...sseData(
          [
            { choices: [{ index: 0, delta: { role: 'assistant', reasoning: 'Thinking ' } }] },
            { choices: [{ index: 0, delta: { reasoning: 'hard.', reasoning_details: [{ type: 'reasoning.text', text: 'hard.' }] } }] },
            { choices: [{ index: 0, delta: { content: 'Here ' } }] },
            { choices: [{ index: 0, delta: { content: 'you go', images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_B64}` } }] } }] },
            { choices: [{ index: 0, delta: { content: '' }, finish_reason: 'stop' }] },
            {
              choices: [{ index: 0, delta: { content: '' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 12, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 10 }, cost: 0.0042 },
            },
          ],
          true,
        ).join(''),
      ]),
    )
    const { out, cb } = collector()
    const result = await streamChat(
      { model: m, apiKey: 'sk-or-test', reasoningEffort: 'low', messages: [{ role: 'user', content: 'Draw a cat' }] },
      cb,
    )
    expect(out.text).toBe('Here you go')
    expect(out.reasoning).toBe('Thinking hard.')
    expect(out.images).toHaveLength(1)
    expect(out.images[0]?.mimeType).toBe('image/png')
    expect(out.images[0]?.blob.size).toBe(8)
    expect(result).toEqual({
      finishReason: 'stop',
      usage: { inputTokens: 12, outputTokens: 30, reasoningTokens: 10, costUsd: 0.0042 },
    })
    expect(calls[0]?.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(calls[0]?.body).toMatchObject({ model: 'google/gemini-2.5-flash-image', stream: true, modalities: ['image', 'text'], reasoning: { effort: 'low' } })
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer sk-or-test')
    expect(headers['X-Title']).toBe('PocketMind')
  })

  it('throws mid-stream errors as ProviderError', async () => {
    mockFetch(() =>
      sseResponse(
        sseData([
          { choices: [{ index: 0, delta: { content: 'Hel' } }] },
          { error: { code: 429, message: 'Rate limit exceeded upstream' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] },
        ]),
      ),
    )
    const { out, cb } = collector()
    const err = await streamChat({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'hi' }] }, cb).catch((e: unknown) => e)
    expect(out.text).toBe('Hel')
    expect(err).toBeInstanceOf(ProviderError)
    expect(err).toMatchObject({ code: 'rate_limited', provider: 'openrouter' })
    expect((err as Error).message).toContain('Rate limit exceeded upstream')
  })

  it('maps HTTP errors before streaming', async () => {
    mockFetch(() => jsonResponse({ error: { code: 402, message: 'This request requires more credits' } }, 402))
    await expect(streamChat({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'hi' }] }, collector().cb)).rejects.toMatchObject({
      code: 'insufficient_credits',
      status: 402,
    })
  })
})

describe('streamChat: OpenAI Responses', () => {
  const m = model({ provider: 'openai', id: 'o4-mini', supportsReasoning: true, pricing: { inputPerMTok: 1, outputPerMTok: 4 } })
  const events = [
    { type: 'response.created', response: { id: 'resp_1' } },
    { type: 'response.reasoning_summary_text.delta', item_id: 'rs_1', summary_index: 0, delta: 'Plan A.' },
    { type: 'response.reasoning_summary_text.delta', item_id: 'rs_1', summary_index: 1, delta: 'Plan B.' },
    { type: 'response.output_text.delta', item_id: 'msg_1', delta: 'Hello' },
    { type: 'response.output_text.delta', item_id: 'msg_1', delta: ' world' },
    {
      type: 'response.completed',
      response: { id: 'resp_1', status: 'completed', usage: { input_tokens: 1000, output_tokens: 500, output_tokens_details: { reasoning_tokens: 200 } } },
    },
  ]
  const stream = () => sseResponse(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`))

  it('streams text and reasoning summaries and computes cost from pricing', async () => {
    const calls = mockFetch(() => stream())
    const { out, cb } = collector()
    const result = await streamChat(
      { model: m, apiKey: 'sk-a', reasoningEffort: 'high', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Hi' }] },
      cb,
    )
    expect(out.text).toBe('Hello world')
    expect(out.reasoning).toBe('Plan A.\n\nPlan B.')
    expect(result).toEqual({ finishReason: 'stop', usage: { inputTokens: 1000, outputTokens: 500, reasoningTokens: 200, costUsd: 0.003 } })
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/responses')
    expect(calls[0]?.body).toMatchObject({ instructions: 'S', store: false, stream: true, reasoning: { effort: 'high', summary: 'auto' } })
  })

  it('retries once without summaries when the org is not verified, and remembers it', async () => {
    const calls = mockFetch((_url, init) => {
      const body = JSON.parse(String(init.body)) as { reasoning?: { summary?: string } }
      if (body.reasoning?.summary) {
        return jsonResponse(
          {
            error: {
              message: 'Your organization must be verified to generate reasoning summaries.',
              type: 'invalid_request_error',
              param: 'reasoning.summary',
              code: 'unsupported_value',
            },
          },
          400,
        )
      }
      return stream()
    })
    const req: ChatRequest = { model: m, apiKey: 'sk-unverified', messages: [{ role: 'user', content: 'Hi' }] }
    const first = collector()
    await streamChat(req, first.cb)
    expect(first.out.text).toBe('Hello world')
    expect(calls).toHaveLength(2)
    expect(calls[1]?.body?.reasoning).toBeUndefined()
    await streamChat(req, collector().cb)
    expect(calls).toHaveLength(3)
  })

  it('throws response.failed as ProviderError', async () => {
    mockFetch(() =>
      sseResponse(
        sseData(
          [{ type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message: 'The model failed to generate a response.' } } }],
          false,
        ),
      ),
    )
    await expect(streamChat({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] }, collector().cb)).rejects.toMatchObject({
      code: 'unknown',
      message: expect.stringContaining('The model failed to generate a response.'),
    })
  })

  it('reports length when the response is incomplete', async () => {
    mockFetch(() =>
      sseResponse(
        sseData(
          [
            { type: 'response.output_text.delta', delta: 'Partial' },
            { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 1, output_tokens: 2 } } },
          ],
          false,
        ),
      ),
    )
    const result = await streamChat({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] }, collector().cb)
    expect(result.finishReason).toBe('length')
  })
})

describe('streamChat: xAI', () => {
  const m = model({ provider: 'xai', id: 'grok-4.3', supportsReasoning: true, pricing: { inputPerMTok: 1.25, outputPerMTok: 2.5 } })

  it('streams through /v1/responses with reasoning text and cost_in_usd_ticks', async () => {
    const calls = mockFetch(() =>
      sseResponse(
        sseData([
          { type: 'response.created', response: { id: 'r1', status: 'in_progress' } },
          { type: 'response.reasoning_text.delta', item_id: 'rs_1', content_index: 0, delta: 'Hmm. ' },
          { type: 'response.output_text.delta', item_id: 'msg_1', delta: '303' },
          {
            type: 'response.completed',
            response: {
              status: 'completed',
              usage: { input_tokens: 32, output_tokens: 9, total_tokens: 151, output_tokens_details: { reasoning_tokens: 110 }, cost_in_usd_ticks: 25_000_000 },
            },
          },
        ]).map((s) => s.replace(/\n\n/g, '\r\n\r\n')),
      ),
    )
    const { out, cb } = collector()
    const result = await streamChat({ model: m, apiKey: 'xai-k', reasoningEffort: 'high', messages: [{ role: 'user', content: '101*3?' }] }, cb)
    expect(out).toMatchObject({ text: '303', reasoning: 'Hmm. ' })
    expect(result).toEqual({ finishReason: 'stop', usage: { inputTokens: 32, outputTokens: 119, reasoningTokens: 110, costUsd: 0.0025 } })
    expect(calls[0]?.url).toBe('https://api.x.ai/v1/responses')
    expect(calls[0]?.body).toMatchObject({ stream: true, store: false, reasoning: { effort: 'high' } })
    expect(calls[0]?.body?.tools).toBeUndefined()
  })

  it('retries without the reasoning effort when the model rejects it', async () => {
    const calls = mockFetch((_url, init) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      if (body.reasoning) {
        return jsonResponse({ code: 'Client specified an invalid argument', error: 'Model grok-4 does not support parameter reasoningEffort.' }, 400)
      }
      return sseResponse(sseData([{ type: 'response.output_text.delta', delta: 'ok' }, { type: 'response.completed', response: {} }]))
    })
    const { out, cb } = collector()
    await streamChat({ model: m, apiKey: 'xai-k', reasoningEffort: 'low', messages: [{ role: 'user', content: 'x' }] }, cb)
    expect(out.text).toBe('ok')
    expect(calls).toHaveLength(2)
    expect(calls[1]?.body?.reasoning).toBeUndefined()
  })

  it('serves Responses-only models such as grok-4.20-multi-agent', async () => {
    const calls = mockFetch(() => sseResponse(sseData([{ type: 'response.output_text.delta', delta: 'Agents agree.' }, { type: 'response.completed', response: {} }])))
    const agents = model({ provider: 'xai', id: 'grok-4.20-multi-agent-0309', supportsReasoning: true })
    const { out, cb } = collector()
    await streamChat({ model: agents, apiKey: 'xai-k', maxOutputTokens: 300, reasoningEffort: 'high', messages: [{ role: 'user', content: 'x' }] }, cb)
    expect(out.text).toBe('Agents agree.')
    expect(calls.map((c) => c.url)).toEqual(['https://api.x.ai/v1/responses'])
    expect(calls[0]?.body).toMatchObject({ model: 'grok-4.20-multi-agent-0309', reasoning: { effort: 'high' } })
    expect(calls[0]?.body?.max_output_tokens).toBeUndefined()
  })

  it('maps mid-stream xAI errors', async () => {
    mockFetch(() =>
      sseResponse(
        sseData(
          [
            { type: 'response.output_text.delta', delta: 'Hel' },
            { type: 'error', status: 429, error: { code: 'rate_limit_exceeded', message: 'Too many requests' } },
          ],
          false,
        ),
      ),
    )
    const { out, cb } = collector()
    const err = await streamChat({ model: m, apiKey: 'xai-k', messages: [{ role: 'user', content: 'x' }] }, cb).catch((e: unknown) => e)
    expect(out.text).toBe('Hel')
    expect(err).toMatchObject({ code: 'rate_limited', provider: 'xai', status: 429 })
  })
})

describe('streamChat: image models', () => {
  it('uses the OpenAI images API with the last user message as prompt', async () => {
    const m = model({ provider: 'openai', id: 'gpt-image-1', kind: 'image', outputModalities: ['image'], pricing: { perImage: 0.04 } })
    const calls = mockFetch(() => jsonResponse({ created: 1, output_format: 'webp', data: [{ b64_json: PNG_B64 }], usage: { input_tokens: 10, output_tokens: 4000 } }))
    const { out, cb } = collector()
    const result = await streamChat(
      {
        model: m,
        apiKey: 'sk-a',
        messages: [
          { role: 'user', content: 'a dog' },
          { role: 'assistant', content: '' },
          { role: 'user', content: '  a red panda astronaut  ' },
        ],
      },
      cb,
    )
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/images/generations')
    expect(calls[0]?.body).toEqual({ model: 'gpt-image-1', prompt: 'a red panda astronaut', n: 1 })
    expect(out.images.map((i) => i.mimeType)).toEqual(['image/webp'])
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 4000, costUsd: 0.04 })
  })

  it('uses the xAI images API with provider cost', async () => {
    const m = model({ provider: 'xai', id: 'grok-imagine-image', kind: 'image', outputModalities: ['image'], pricing: { perImage: 0.02 } })
    const calls = mockFetch(() => jsonResponse({ data: [{ b64_json: PNG_B64, mime_type: 'image/jpeg' }], usage: { cost_in_usd_ticks: 700_000_000 } }))
    const { out, cb } = collector()
    const result = await streamChat({ model: m, apiKey: 'xai-k', messages: [{ role: 'user', content: 'a fox' }] }, cb)
    expect(calls[0]?.body).toEqual({ model: 'grok-imagine-image', prompt: 'a fox', n: 1, response_format: 'b64_json' })
    expect(out.images[0]?.mimeType).toBe('image/jpeg')
    expect(result.usage?.costUsd).toBe(0.07)
  })

  it('uses the OpenRouter images API', async () => {
    const m = model({ provider: 'openrouter', id: 'openai/gpt-image-2.5-flare', kind: 'image', outputModalities: ['image'] })
    const calls = mockFetch(() => jsonResponse({ data: [{ b64_json: PNG_B64, media_type: 'image/png' }], usage: { prompt_tokens: 5, completion_tokens: 100, cost: 0.011 } }))
    const { out, cb } = collector()
    const result = await streamChat({ model: m, apiKey: 'sk-or', messages: [{ role: 'user', content: 'a lake' }] }, cb)
    expect(calls[0]?.url).toBe('https://openrouter.ai/api/v1/images')
    expect(out.images).toHaveLength(1)
    expect(result.usage).toEqual({ inputTokens: 5, outputTokens: 100, costUsd: 0.011 })
  })

  it('rejects an empty prompt', async () => {
    const m = model({ provider: 'openai', id: 'gpt-image-1', kind: 'image' })
    mockFetch(() => jsonResponse({}))
    await expect(streamChat({ model: m, apiKey: 'k', messages: [{ role: 'user', content: '  ' }] }, collector().cb)).rejects.toMatchObject({
      code: 'bad_request',
    })
  })
})

describe('streamChat: transport', () => {
  const m = model({ provider: 'openrouter', id: 'a/b' })

  it('maps a failed fetch to network', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    await expect(streamChat({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] }, collector().cb)).rejects.toMatchObject({
      code: 'network',
    })
  })

  it('maps an abort mid-stream to aborted', async () => {
    const ctrl = new AbortController()
    mockFetch(() => {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hi' } }] })}\n\n`))
          ctrl.signal.addEventListener('abort', () => c.error(new DOMException('The operation was aborted.', 'AbortError')))
        },
      })
      return new Response(body, { status: 200 })
    })
    const { out, cb } = collector()
    const p = streamChat(
      {
        model: m,
        apiKey: 'k',
        signal: ctrl.signal,
        messages: [{ role: 'user', content: 'x' }],
      },
      {
        ...cb,
        onText: (d) => {
          cb.onText(d)
          ctrl.abort()
        },
      },
    )
    await expect(p).rejects.toMatchObject({ code: 'aborted' })
    expect(out.text).toBe('Hi')
  })

  it('does not report callback bugs as network errors', async () => {
    mockFetch(() => sseResponse(sseData([{ choices: [{ delta: { content: 'Hi' } }] }])))
    const err = await streamChat(
      { model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] },
      {
        onText: () => {
          throw new TypeError('cannot read properties of undefined')
        },
      },
    ).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'unknown' })
  })

  it('rejects immediately when already aborted', async () => {
    const calls = mockFetch(() => jsonResponse({}))
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(
      streamChat({ model: m, apiKey: 'k', signal: ctrl.signal, messages: [{ role: 'user', content: 'x' }] }, collector().cb),
    ).rejects.toMatchObject({ code: 'aborted' })
    expect(calls).toHaveLength(0)
  })
})

describe('completeText / validateKey / listModels / credits', () => {
  it('completeText returns the whole trimmed text', async () => {
    mockFetch(() => sseResponse(sseData([{ choices: [{ delta: { content: '  Trip ' } }] }, { choices: [{ delta: { content: 'to Pune ' } }] }])))
    const text = await completeText({ model: model({ provider: 'openrouter', id: 'a/b' }), apiKey: 'k', messages: [{ role: 'user', content: 'title?' }] })
    expect(text).toBe('Trip to Pune')
  })

  it('validateKey never throws', async () => {
    mockFetch(() => jsonResponse({ error: { code: 401, message: 'User not found.' } }, 401))
    expect(await validateKey('openrouter', 'sk-or-bad')).toMatchObject({ ok: false, code: 'invalid_key' })
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    expect(await validateKey('openai', 'sk-x')).toMatchObject({ ok: false, code: 'network' })
    expect(await validateKey('xai', '  ')).toMatchObject({ ok: false, code: 'invalid_key' })
  })

  it('validateKey reports OpenRouter credits when available', async () => {
    mockFetch((url) => (url.endsWith('/credits') ? jsonResponse({ data: { total_credits: 5, total_usage: 1 } }) : jsonResponse({ data: { label: 'x' } })))
    expect(await validateKey('openrouter', 'sk-or-ok')).toEqual({ ok: true, creditsUsd: 4 })
  })

  it('listModels throws ProviderError and normalizes OpenRouter', async () => {
    mockFetch(() => jsonResponse({ error: { code: 401, message: 'User not found.' } }, 401))
    await expect(listModels('openrouter', 'bad')).rejects.toBeInstanceOf(ProviderError)
    mockFetch(() =>
      jsonResponse({
        data: [{ id: 'a/b', name: 'A: B', architecture: { input_modalities: ['text'], output_modalities: ['text'] }, pricing: { prompt: '0.000001', completion: '0.000002' } }],
      }),
    )
    expect(await listModels('openrouter', 'ok')).toEqual([
      expect.objectContaining({ key: 'openrouter:a/b', pricing: { inputPerMTok: 1, outputPerMTok: 2 } }),
    ])
  })

  it('getOpenRouterCredits never throws', async () => {
    mockFetch(() => {
      throw new Error('boom')
    })
    expect(await getOpenRouterCredits('k')).toBeUndefined()
  })
})
