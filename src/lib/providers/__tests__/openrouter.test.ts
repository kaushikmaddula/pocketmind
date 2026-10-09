import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '@/lib/types'
import { buildOpenRouterChatBody, normalizeOpenRouterModels, openRouterCredits, openRouterHeaders, perMTok } from '../openrouter'
import fixture from './fixtures/openrouter-models.json'
import { jsonResponse, mockFetch, model } from './helpers'

afterEach(() => {
  vi.unstubAllGlobals()
})

const models = normalizeOpenRouterModels(fixture.data)
const byId = (id: string) => models.find((m) => m.id === id)

describe('normalizeOpenRouterModels', () => {
  it('keys, names and context', () => {
    const m = byId('openai/gpt-4o-mini')!
    expect(m).toMatchObject({
      key: 'openrouter:openai/gpt-4o-mini',
      provider: 'openrouter',
      name: 'OpenAI: GPT-4o-mini',
      contextLength: 128000,
      kind: 'chat',
      createdAt: 1721260800,
      free: false,
    })
    expect(m.description).toBeTruthy()
  })

  it('converts per-token price strings to USD per 1M tokens', () => {
    expect(byId('openai/gpt-4o-mini')!.pricing).toEqual({ inputPerMTok: 0.15, outputPerMTok: 0.6 })
    expect(byId('openai/gpt-5-mini')!.pricing).toEqual({ inputPerMTok: 0.25, outputPerMTok: 2 })
    expect(perMTok('-1')).toBeUndefined()
    expect(perMTok('0')).toBe(0)
  })

  it('maps modalities and capabilities', () => {
    const mini = byId('openai/gpt-4o-mini')!
    expect(mini.inputModalities).toEqual(['text', 'image', 'file'])
    expect(mini.outputModalities).toEqual(['text'])
    expect(mini.supportsReasoning).toBe(false)
    expect(mini.supportsTools).toBe(true)
    expect(byId('openai/gpt-5-mini')!.supportsReasoning).toBe(true)
    const img = byId('google/gemini-2.5-flash-image')!
    expect(img.outputModalities).toEqual(['image', 'text'])
    expect(img.kind).toBe('chat')
    expect(img.supportsTools).toBe(false)
  })

  it('treats image-only output models as kind image priced by image tokens', () => {
    const m = byId('openai/gpt-image-2.5-flare')!
    expect(m.kind).toBe('image')
    expect(m.outputModalities).toEqual(['image'])
    expect(m.pricing).toEqual({ inputPerMTok: 8, outputPerMTok: 30 })
    expect(m.free).toBe(false)
  })

  it('detects free models and unknown (dynamic) pricing', () => {
    expect(byId('liquid/lfm-2.5-2.6b:free')!.free).toBe(true)
    const auto = byId('openrouter/auto')!
    expect(auto.pricing).toBeUndefined()
    expect(auto.free).toBe(false)
  })

  it('skips :batch variants and models that output neither text nor image', () => {
    expect(byId('openai/gpt-4o-mini:batch')).toBeUndefined()
    expect(byId('google/gemini-embedding-2')).toBeUndefined()
    expect(models).toHaveLength(8)
  })
})

describe('buildOpenRouterChatBody', () => {
  const imageAtt: Attachment = {
    id: 'a1',
    kind: 'image',
    name: 'cat.jpg',
    mimeType: 'image/jpeg',
    size: 3,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
  }
  const pdfAtt: Attachment = {
    id: 'a2',
    kind: 'file',
    name: 'doc.pdf',
    mimeType: 'application/pdf',
    size: 4,
    blob: new Blob(['%PDF'], { type: 'application/pdf' }),
  }

  it('builds a streaming request with multimodal user parts', async () => {
    const m = model({ provider: 'openrouter', id: 'openai/gpt-4o-mini', inputModalities: ['text', 'image', 'file'] })
    const body = await buildOpenRouterChatBody({
      model: m,
      apiKey: 'k',
      temperature: 0.7,
      maxOutputTokens: 500,
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Hi', attachments: [imageAtt, pdfAtt] },
        { role: 'assistant', content: 'Hello!', attachments: [imageAtt] },
        { role: 'assistant', content: '' },
        { role: 'user', content: 'Describe' },
      ],
    })
    expect(body).toEqual({
      model: 'openai/gpt-4o-mini',
      stream: true,
      temperature: 0.7,
      max_tokens: 500,
      provider: { sort: 'latency' },
      messages: [
        { role: 'system', content: 'Be brief.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Hi' },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AQID' } },
            { type: 'file', file: { filename: 'doc.pdf', file_data: 'data:application/pdf;base64,JVBERg==' } },
          ],
        },
        { role: 'assistant', content: 'Hello!' },
        { role: 'user', content: 'Describe' },
      ],
    })
  })

  it('sends an explicit reasoning effort only, leaving the default to the model, and drops temperature for them', async () => {
    const reasoning = model({ provider: 'openrouter', id: 'openai/gpt-5-mini', supportsReasoning: true })
    const base = { apiKey: 'k', messages: [{ role: 'user' as const, content: 'x' }], temperature: 1 }
    expect(await buildOpenRouterChatBody({ ...base, model: reasoning, reasoningEffort: 'high' })).toMatchObject({
      reasoning: { effort: 'high' },
    })
    const noEffort = await buildOpenRouterChatBody({ ...base, model: reasoning, reasoningEffort: 'default' })
    expect(noEffort.reasoning).toBeUndefined()
    expect(noEffort.temperature).toBeUndefined()
    expect((await buildOpenRouterChatBody({ ...base, model: reasoning })).reasoning).toBeUndefined()
    const plain = await buildOpenRouterChatBody({ ...base, model: model({ provider: 'openrouter', id: 'x/y' }), reasoningEffort: 'high' })
    expect(plain.reasoning).toBeUndefined()
    expect(plain.temperature).toBe(1)
    const plainNoEffort = await buildOpenRouterChatBody({ ...base, model: model({ provider: 'openrouter', id: 'x/y' }) })
    expect(plainNoEffort.reasoning).toBeUndefined()
  })

  it('omits max_tokens unless maxOutputTokens is set', async () => {
    const m = model({ provider: 'openrouter', id: 'openai/gpt-4o-mini' })
    const base = { model: m, apiKey: 'k', messages: [{ role: 'user' as const, content: 'x' }] }
    expect((await buildOpenRouterChatBody(base)).max_tokens).toBeUndefined()
    expect((await buildOpenRouterChatBody({ ...base, maxOutputTokens: 500 })).max_tokens).toBe(500)
    expect((await buildOpenRouterChatBody({ ...base, maxOutputTokens: 4096 })).max_tokens).toBe(4096)
  })

  it('asks image-output models for image + text modalities', async () => {
    const m = model({ provider: 'openrouter', id: 'google/gemini-2.5-flash-image', outputModalities: ['image', 'text'] })
    const body = await buildOpenRouterChatBody({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'draw' }] })
    expect(body.modalities).toEqual(['image', 'text'])
  })

  it('replaces attachments the model cannot read with a note', async () => {
    const m = model({ provider: 'openrouter', id: 'text/only' })
    const body = await buildOpenRouterChatBody({
      model: m,
      apiKey: 'k',
      messages: [{ role: 'user', content: 'see', attachments: [imageAtt] }],
    })
    expect(body.messages).toEqual([{ role: 'user', content: 'see\n\n[Attachment "cat.jpg" omitted: this model can\'t read this file type]' }])
  })
})

describe('headers and credits', () => {
  it('sends attribution headers', () => {
    expect(openRouterHeaders('sk-or-1')).toMatchObject({
      Authorization: 'Bearer sk-or-1',
      'X-Title': 'PocketMind',
      'HTTP-Referer': location.origin,
    })
  })

  it('computes credits from /credits', async () => {
    mockFetch(() => jsonResponse({ data: { total_credits: 10.5, total_usage: 2.25 } }))
    expect(await openRouterCredits('k')).toBe(8.25)
  })

  it('falls back to the key limit when /credits needs a management key', async () => {
    const calls = mockFetch((url) =>
      url.endsWith('/credits')
        ? jsonResponse({ error: { code: 403, message: 'Only management keys can perform this operation' } }, 403)
        : jsonResponse({ data: { limit: 20, limit_remaining: 12.5, usage: 7.5 } }),
    )
    expect(await openRouterCredits('k')).toBe(12.5)
    expect(calls.map((c) => c.url)).toEqual(['https://openrouter.ai/api/v1/credits', 'https://openrouter.ai/api/v1/key'])
  })

  it('returns undefined when nothing is known', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    expect(await openRouterCredits('k')).toBeUndefined()
  })
})
