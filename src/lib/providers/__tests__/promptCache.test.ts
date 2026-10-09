import { describe, expect, it } from 'vitest'
import type { Attachment } from '@/lib/types'
import type { CompatMessage } from '../chatCompletions'
import { buildOpenAIResponsesBody } from '../openai'
import { buildOpenRouterChatBody } from '../openrouter'
import { addCacheBreakpoints, needsCacheBreakpoints } from '../promptCache'
import type { ChatRequest, ChatRequestMessage } from '../types'
import { buildXaiResponsesBody } from '../xai'
import { model } from './helpers'

const long = (label: string) => `${label} ${'lorem ipsum '.repeat(250)}`
const EPHEMERAL = { type: 'ephemeral' }

function marks(messages: unknown): number {
  return JSON.stringify(messages).split('"cache_control"').length - 1
}

describe('OpenRouter routing', () => {
  const m = model({
    provider: 'openrouter',
    id: 'google/gemini-2.5-flash-image',
    outputModalities: ['image', 'text'],
    supportsReasoning: true,
    supportsWebSearch: true,
  })
  const base: ChatRequest = { model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }], webSearch: true }

  it('maps fastest (default) → latency, cheapest → price, balanced → no sort', async () => {
    expect((await buildOpenRouterChatBody(base)).provider).toEqual({ sort: 'latency' })
    expect((await buildOpenRouterChatBody({ ...base, routing: 'fastest' })).provider).toEqual({ sort: 'latency' })
    expect((await buildOpenRouterChatBody({ ...base, routing: 'cheapest' })).provider).toEqual({ sort: 'price' })
    expect((await buildOpenRouterChatBody({ ...base, routing: 'balanced' })).provider).toBeUndefined()
  })

  it('coexists with web search, reasoning and image output', async () => {
    const body = await buildOpenRouterChatBody({ ...base, routing: 'cheapest', reasoningEffort: 'high' })
    expect(body).toMatchObject({
      provider: { sort: 'price' },
      plugins: [{ id: 'web' }],
      reasoning: { effort: 'high' },
      modalities: ['image', 'text'],
    })
  })

  it('pins a chat to its cache with session_id, plus prompt_cache_key for OpenAI models', async () => {
    const claude = await buildOpenRouterChatBody({ ...base, model: model({ provider: 'openrouter', id: 'anthropic/claude-sonnet-5' }), cacheKey: 'conv_1' })
    expect(claude).toMatchObject({ session_id: 'conv_1' })
    expect(claude.prompt_cache_key).toBeUndefined()
    const gpt = await buildOpenRouterChatBody({ ...base, model: model({ provider: 'openrouter', id: 'openai/gpt-5.6-sol' }), cacheKey: 'conv_1' })
    expect(gpt).toMatchObject({ session_id: 'conv_1', prompt_cache_key: 'conv_1' })
    expect((await buildOpenRouterChatBody(base)).session_id).toBeUndefined()
  })
})

describe('Anthropic cache_control breakpoints', () => {
  const claude = model({ provider: 'openrouter', id: 'anthropic/claude-sonnet-5', inputModalities: ['text', 'image'] })
  const chat: ChatRequestMessage[] = [
    { role: 'system', content: long('You are helpful.') },
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: long('First answer') },
    { role: 'user', content: 'Second question' },
    { role: 'assistant', content: 'Second answer' },
    { role: 'user', content: 'Newest question' },
  ]

  it('marks the system prompt and the last two user messages', async () => {
    const body = await buildOpenRouterChatBody({ model: claude, apiKey: 'k', messages: chat, promptCache: true })
    const messages = body.messages as CompatMessage[]
    expect(messages[0]).toEqual({ role: 'system', content: [{ type: 'text', text: chat[0]!.content, cache_control: EPHEMERAL }] })
    expect(messages[1]).toEqual({ role: 'user', content: 'First question' })
    expect(messages[2]).toEqual({ role: 'assistant', content: chat[2]!.content })
    expect(messages[3]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Second question', cache_control: EPHEMERAL }] })
    expect(messages[4]).toEqual({ role: 'assistant', content: 'Second answer' })
    expect(messages[5]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Newest question', cache_control: EPHEMERAL }] })
    expect(marks(messages)).toBeLessThanOrEqual(4)
  })

  it('keeps stable instructions cached apart from a later system block, within 4 breakpoints', async () => {
    const messages: ChatRequestMessage[] = [{ role: 'system', content: long('Instructions') }, { role: 'system', content: 'Memories: likes tea' }, ...chat.slice(1)]
    const body = await buildOpenRouterChatBody({ model: claude, apiKey: 'k', messages, promptCache: true })
    const out = body.messages as CompatMessage[]
    expect(marks(out[0])).toBe(1)
    expect(marks(out[1])).toBe(1)
    expect(marks(out)).toBe(4)
  })

  it('leaves the request alone without promptCache or for implicitly caching models', async () => {
    const plain = await buildOpenRouterChatBody({ model: claude, apiKey: 'k', messages: chat })
    expect(marks(plain.messages)).toBe(0)
    const gpt = await buildOpenRouterChatBody({ model: model({ provider: 'openrouter', id: 'openai/gpt-5-mini' }), apiKey: 'k', messages: chat, promptCache: true })
    expect(marks(gpt.messages)).toBe(0)
  })

  it('skips prompts below the smallest cacheable size', async () => {
    const tiny: ChatRequestMessage[] = [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hi' },
    ]
    const body = await buildOpenRouterChatBody({ model: claude, apiKey: 'k', messages: tiny, promptCache: true })
    expect(body.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hi' },
    ])
  })

  it('puts the breakpoint on the last text part of a message with attachments', () => {
    const out = addCacheBreakpoints([
      { role: 'system', content: long('sys') },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Look' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } },
        ],
      },
    ])
    expect(out[1]?.content).toEqual([
      { type: 'text', text: 'Look', cache_control: EPHEMERAL },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } },
    ])
  })

  it('handles attachment parts in a real request', async () => {
    const att: Attachment = { id: 'a', kind: 'image', name: 'a.png', mimeType: 'image/png', size: 1, blob: new Blob([new Uint8Array([1])], { type: 'image/png' }) }
    const body = await buildOpenRouterChatBody({
      model: claude,
      apiKey: 'k',
      promptCache: true,
      messages: [{ role: 'system', content: long('sys') }, { role: 'user', content: 'What is this?', attachments: [att] }],
    })
    expect(marks(body.messages)).toBe(2)
  })

  it('knows which models need explicit breakpoints', () => {
    expect(needsCacheBreakpoints('anthropic/claude-haiku-5.5')).toBe(true)
    expect(needsCacheBreakpoints('qwen/qwen3-max')).toBe(true)
    expect(needsCacheBreakpoints('qwen/qwen-plus')).toBe(true)
    expect(needsCacheBreakpoints('qwen/qwen3.5-plus-02-15')).toBe(false)
    expect(needsCacheBreakpoints('google/gemini-2.5-flash')).toBe(false)
    expect(needsCacheBreakpoints('openai/gpt-5-mini')).toBe(false)
  })
})

describe('OpenAI Responses prefix', () => {
  it('keeps instructions identical when the volatile system message changes', async () => {
    const m = model({ provider: 'openai', id: 'gpt-5-mini' })
    const turn = (volatile: string) =>
      buildOpenAIResponsesBody({
        model: m,
        apiKey: 'k',
        messages: [
          { role: 'system', content: 'Stable instructions.' },
          { role: 'system', content: volatile },
          { role: 'user', content: 'Hi' },
          { role: 'system', content: '  ' },
          { role: 'assistant', content: 'Hello' },
          { role: 'system', content: 'Late note' },
          { role: 'user', content: 'Again' },
        ],
      })
    const a = await turn('Time: 10:00. Memories: tea.')
    const b = await turn('Time: 10:05. Memories: tea, Pune.')
    expect(a.instructions).toBe('Stable instructions.')
    expect(b.instructions).toBe(a.instructions)
    expect((a.input as { role: string }[]).map((i) => i.role)).toEqual(['developer', 'user', 'assistant', 'developer', 'user'])
    expect((b.input as unknown[])[0]).toEqual({ role: 'developer', content: [{ type: 'input_text', text: 'Time: 10:05. Memories: tea, Pune.' }] })
  })
})

describe('prompt_cache_key', () => {
  it('is sent on OpenAI Responses when a cache key is given', async () => {
    const m = model({ provider: 'openai', id: 'gpt-5-mini' })
    expect(await buildOpenAIResponsesBody({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }], cacheKey: 'conv_42' })).toMatchObject({
      prompt_cache_key: 'conv_42',
    })
    expect((await buildOpenAIResponsesBody({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] })).prompt_cache_key).toBeUndefined()
  })

  it('stays within OpenAI’s 64-character limit, stably', async () => {
    const m = model({ provider: 'openai', id: 'gpt-5-mini' })
    const cacheKey = `conversation:${'x'.repeat(80)}`
    const a = await buildOpenAIResponsesBody({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }], cacheKey })
    const b = await buildOpenAIResponsesBody({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'y' }], cacheKey })
    expect(String(a.prompt_cache_key).length).toBeLessThanOrEqual(64)
    expect(a.prompt_cache_key).toBe(b.prompt_cache_key)
  })

  it('is sent on xAI Responses', async () => {
    const m = model({ provider: 'xai', id: 'grok-4.3' })
    expect(await buildXaiResponsesBody({ model: m, apiKey: 'k', messages: [{ role: 'user', content: 'x' }], cacheKey: 'conv_7' })).toMatchObject({
      prompt_cache_key: 'conv_7',
    })
  })
})
