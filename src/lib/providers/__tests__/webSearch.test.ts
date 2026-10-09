import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, Citation } from '@/lib/types'
import { streamChat } from '../index'
import { buildOpenAIResponsesBody } from '../openai'
import { buildOpenRouterChatBody } from '../openrouter'
import type { ChatRequest, StreamCallbacks } from '../types'
import { buildXaiResponsesBody } from '../xai'
import openaiEvents from './fixtures/openai-web-search-stream.json'
import openrouterChunks from './fixtures/openrouter-web-search-stream.json'
import xaiEvents from './fixtures/xai-web-search-stream.json'
import { jsonResponse, mockFetch, model, sseData, sseResponse } from './helpers'

afterEach(() => {
  vi.unstubAllGlobals()
})

function collector() {
  const out = { text: '', reasoning: '', citations: [] as Citation[][] }
  const cb: StreamCallbacks = {
    onText: (d) => {
      out.text += d
    },
    onReasoning: (d) => {
      out.reasoning += d
    },
    onCitations: (list) => {
      out.citations.push(list)
    },
  }
  return { out, cb }
}

/** Responses API streams name each event in both `event:` and the JSON `type`. */
function namedEvents(events: { type: string }[]): Response {
  return sseResponse([...events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`), 'data: [DONE]\n\n'])
}

const ask = (overrides: Partial<ChatRequest> & Pick<ChatRequest, 'model'>): ChatRequest => ({
  apiKey: 'k',
  messages: [{ role: 'user', content: 'What happened today?' }],
  ...overrides,
})

describe('request bodies', () => {
  it('OpenRouter adds the web plugin only when search is on and supported', async () => {
    const m = model({ provider: 'openrouter', id: 'anthropic/claude-haiku-5.5', supportsWebSearch: true })
    expect((await buildOpenRouterChatBody(ask({ model: m, webSearch: true }))).plugins).toEqual([{ id: 'web' }])
    expect((await buildOpenRouterChatBody(ask({ model: m, webSearch: false }))).plugins).toBeUndefined()
    expect((await buildOpenRouterChatBody(ask({ model: m }))).plugins).toBeUndefined()
    const unsupported = model({ provider: 'openrouter', id: 'x/y', supportsWebSearch: false })
    expect((await buildOpenRouterChatBody(ask({ model: unsupported, webSearch: true }))).plugins).toBeUndefined()
  })

  it('OpenAI adds the web_search tool only when search is on and supported', async () => {
    const m = model({ provider: 'openai', id: 'gpt-5.5', supportsReasoning: true, supportsWebSearch: true })
    expect((await buildOpenAIResponsesBody(ask({ model: m, webSearch: true }))).tools).toEqual([{ type: 'web_search' }])
    expect((await buildOpenAIResponsesBody(ask({ model: m, webSearch: false }))).tools).toBeUndefined()
    const nano = model({ provider: 'openai', id: 'gpt-4.1-nano', supportsWebSearch: false })
    expect((await buildOpenAIResponsesBody(ask({ model: nano, webSearch: true }))).tools).toBeUndefined()
  })

  it('xAI builds a Responses body with the web_search tool', async () => {
    const img: Attachment = {
      id: 'i',
      kind: 'image',
      name: 'a.png',
      mimeType: 'image/png',
      size: 3,
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    }
    const m = model({ provider: 'xai', id: 'grok-4.3', inputModalities: ['text', 'image'], supportsReasoning: true, supportsWebSearch: true })
    const body = await buildXaiResponsesBody({
      model: m,
      apiKey: 'k',
      webSearch: true,
      reasoningEffort: 'medium',
      temperature: 0.4,
      maxOutputTokens: 900,
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'What is this?', attachments: [img] },
        { role: 'assistant', content: 'A logo.' },
        { role: 'assistant', content: ' ' },
        { role: 'user', content: 'Who makes it?' },
      ],
    })
    expect(body).toEqual({
      model: 'grok-4.3',
      stream: true,
      store: false,
      tools: [{ type: 'web_search' }],
      reasoning: { effort: 'medium' },
      max_output_tokens: 900,
      input: [
        { role: 'system', content: 'Be brief.' },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'What is this?' },
            { type: 'input_image', image_url: 'data:image/png;base64,AQID' },
          ],
        },
        { role: 'assistant', content: 'A logo.' },
        { role: 'user', content: 'Who makes it?' },
      ],
    })
  })

  it('xAI adds the tool only when search is on and supported, never legacy search_parameters', async () => {
    const m = model({ provider: 'xai', id: 'grok-4.3', supportsWebSearch: true })
    expect((await buildXaiResponsesBody(ask({ model: m, webSearch: false }))).tools).toBeUndefined()
    const grok3 = model({ provider: 'xai', id: 'grok-3-mini', supportsWebSearch: false })
    expect((await buildXaiResponsesBody(ask({ model: grok3, webSearch: true }))).tools).toBeUndefined()
    expect((await buildXaiResponsesBody(ask({ model: m, webSearch: true }))).search_parameters).toBeUndefined()
  })

  it('skips efforts outside a model’s documented subset', async () => {
    const pro = model({ provider: 'openai', id: 'gpt-5-pro', supportsReasoning: true, reasoningEfforts: ['high'] })
    expect((await buildOpenAIResponsesBody(ask({ model: pro, reasoningEffort: 'low' }))).reasoning).toEqual({ summary: 'auto' })
    expect((await buildOpenAIResponsesBody(ask({ model: pro, reasoningEffort: 'high' }))).reasoning).toEqual({ effort: 'high', summary: 'auto' })
  })
})

describe('streamed citations', () => {
  it('OpenRouter: url_citation annotations on deltas, deduped, titles filled in later', async () => {
    const calls = mockFetch(() => sseResponse(sseData(openrouterChunks)))
    const m = model({ provider: 'openrouter', id: 'anthropic/claude-haiku-5.5', supportsWebSearch: true, pricing: { inputPerMTok: 1, outputPerMTok: 5 } })
    const { out, cb } = collector()
    const result = await streamChat(ask({ model: m, webSearch: true }), cb)
    expect(calls[0]?.body?.plugins).toEqual([{ id: 'web' }])
    expect(out.text).toBe('Pune is warm today ([weather.com](https://weather.com/weather/today/l/Pune)).')
    expect(out.citations).toHaveLength(2)
    expect(out.citations[0]).toEqual([
      { url: 'https://weather.com/weather/today/l/Pune', title: 'Pune Weather Today' },
      { url: 'https://www.timeanddate.com/weather/india/pune' },
    ])
    expect(out.citations[1]).toEqual([
      { url: 'https://weather.com/weather/today/l/Pune', title: 'Pune Weather Today' },
      { url: 'https://www.timeanddate.com/weather/india/pune', title: 'Weather in Pune, India' },
    ])
    expect(result.usage?.costUsd).toBe(0.0213)
  })

  it('OpenAI: annotation.added events stream sources and search calls are priced', async () => {
    const calls = mockFetch(() => namedEvents(openaiEvents))
    const m = model({ provider: 'openai', id: 'gpt-4.1', supportsWebSearch: true, pricing: { inputPerMTok: 2, outputPerMTok: 8 } })
    const { out, cb } = collector()
    const result = await streamChat(ask({ model: m, webSearch: true }), cb)
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/responses')
    expect(calls[0]?.body?.tools).toEqual([{ type: 'web_search' }])
    expect(out.text).toContain('A coral reef bounced back')
    expect(out.citations).toEqual([
      [{ url: 'https://apnews.com/article/coral-reef', title: 'Coral reef bounces back after record heat' }],
      [
        { url: 'https://apnews.com/article/coral-reef', title: 'Coral reef bounces back after record heat' },
        { url: 'https://www.bbc.co.uk/news/science', title: 'Science news' },
      ],
    ])
    // 2000 × $2/M + 100 × $8/M + one $0.01 search call
    expect(result).toEqual({ finishReason: 'stop', usage: { inputTokens: 2000, outputTokens: 100, costUsd: 0.0148 } })
  })

  it('OpenAI: picks up annotations that only arrive on the final response', async () => {
    const final = openaiEvents.filter((e) => e.type !== 'response.output_text.annotation.added' && e.type !== 'response.content_part.done')
    mockFetch(() => namedEvents(final))
    const { out, cb } = collector()
    await streamChat(ask({ model: model({ provider: 'openai', id: 'gpt-4.1', supportsWebSearch: true }), webSearch: true }), cb)
    expect(out.citations).toHaveLength(1)
    expect(out.citations[0]?.map((c) => c.url)).toEqual(['https://apnews.com/article/coral-reef', 'https://www.bbc.co.uk/news/science'])
  })

  it('xAI: routes search through /v1/responses, drops numeric labels, uses tick cost', async () => {
    const calls = mockFetch(() => sseResponse(sseData(xaiEvents)))
    const m = model({ provider: 'xai', id: 'grok-4.3', supportsReasoning: true, supportsWebSearch: true, pricing: { inputPerMTok: 1.25, outputPerMTok: 2.5 } })
    const { out, cb } = collector()
    const result = await streamChat(ask({ model: m, webSearch: true, reasoningEffort: 'low' }), cb)
    expect(calls[0]?.url).toBe('https://api.x.ai/v1/responses')
    expect(calls[0]?.body).toMatchObject({ tools: [{ type: 'web_search' }], reasoning: { effort: 'low' }, store: false })
    expect(out.reasoning).toBe('Searching the web.')
    expect(out.text).toContain('[[1]](https://x.ai/company)')
    expect(out.citations).toEqual([[{ url: 'https://x.ai/company' }, { url: 'https://x.ai/' }, { url: 'https://en.wikipedia.org/wiki/XAI_(company)' }]])
    expect(result).toEqual({ finishReason: 'stop', usage: { inputTokens: 3200, outputTokens: 300, reasoningTokens: 240, costUsd: 0.0105 } })
  })

  it('xAI: falls back to the response-level citations list when nothing is annotated', async () => {
    mockFetch(() =>
      sseResponse(
        sseData([
          { type: 'response.output_text.delta', delta: 'Done.' },
          { type: 'response.completed', response: { output: [], citations: ['https://x.ai/news', 'https://x.ai/news/', 'javascript:alert(1)'] } },
        ]),
      ),
    )
    const { out, cb } = collector()
    await streamChat(ask({ model: model({ provider: 'xai', id: 'grok-4.3', supportsWebSearch: true }), webSearch: true }), cb)
    expect(out.citations).toEqual([[{ url: 'https://x.ai/news' }]])
  })

  it('xAI: without search uses /v1/responses with no tools', async () => {
    const calls = mockFetch(() => sseResponse(sseData([{ type: 'response.output_text.delta', delta: 'hi' }, { type: 'response.completed', response: {} }])))
    const { out, cb } = collector()
    await streamChat(ask({ model: model({ provider: 'xai', id: 'grok-4.3', supportsWebSearch: true }), webSearch: false }), cb)
    expect(calls[0]?.url).toBe('https://api.x.ai/v1/responses')
    expect(calls[0]?.body?.tools).toBeUndefined()
    expect(out).toMatchObject({ text: 'hi', citations: [] })
  })

  it('xAI: retries a search request without the effort the model rejects', async () => {
    const calls = mockFetch((_url, init) => {
      const body = JSON.parse(String(init.body)) as { reasoning?: unknown }
      if (body.reasoning) return jsonResponse({ code: 'Client specified an invalid argument', error: 'Model does not support parameter reasoningEffort.' }, 400)
      return sseResponse(sseData([{ type: 'response.output_text.delta', delta: 'ok' }, { type: 'response.completed', response: {} }]))
    })
    const m = model({ provider: 'xai', id: 'grok-4.20-0309-non-reasoning', supportsReasoning: true, supportsWebSearch: true })
    const { out, cb } = collector()
    await streamChat(ask({ model: m, webSearch: true, reasoningEffort: 'high' }), cb)
    expect(out.text).toBe('ok')
    expect(calls).toHaveLength(2)
    expect(calls[1]?.url).toBe('https://api.x.ai/v1/responses')
    expect(calls[1]?.body?.reasoning).toBeUndefined()
  })

  it('ignores webSearch for models without native search', async () => {
    const calls = mockFetch(() => sseResponse(sseData([{ type: 'response.completed', response: {} }])))
    await streamChat(ask({ model: model({ provider: 'openai', id: 'o3-mini', supportsWebSearch: false }), webSearch: true }), collector().cb)
    expect(calls[0]?.body?.tools).toBeUndefined()
  })
})
