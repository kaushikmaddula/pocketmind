import { describe, expect, it } from 'vitest'
import { model } from '@/lib/providers/__tests__/helpers'
import type { ModelInfo } from '@/lib/types'
import { pickHelperModel } from '../helper'

const chat = (id: string, input: number, output: number, extra: Partial<ModelInfo> = {}): ModelInfo =>
  model({ provider: 'openrouter', id, contextLength: 128_000, pricing: { inputPerMTok: input, outputPerMTok: output }, ...extra })

describe('pickHelperModel', () => {
  it('returns undefined for an empty or unsuitable list', () => {
    expect(pickHelperModel([])).toBeUndefined()
    expect(pickHelperModel([chat('img/x', 0.1, 0.1, { kind: 'image', outputModalities: ['image'] })])).toBeUndefined()
  })

  it('prefers paid small non-reasoning models with the lowest price', () => {
    const picked = pickHelperModel([
      chat('openai/gpt-5', 1.25, 10, { supportsReasoning: true }),
      chat('openai/gpt-5-nano', 0.05, 0.4, { supportsReasoning: true }),
      chat('openai/gpt-4o-mini', 0.15, 0.6),
      chat('openai/gpt-4.1-nano', 0.1, 0.4),
      chat('meta-llama/llama-3.2-3b-instruct', 0.02, 0.02),
      chat('vendor/chat:free', 0, 0, { free: true }),
    ])
    expect(picked?.id).toBe('openai/gpt-4.1-nano')
  })

  it('prefers paid over free and free over unknown pricing', () => {
    const free = chat('a/tiny-mini:free', 0, 0, { free: true })
    const unknown = model({ provider: 'openai', id: 'gpt-4.1-mini' })
    expect(pickHelperModel([free, chat('b/big-model', 5, 15)])?.id).toBe('b/big-model')
    expect(pickHelperModel([unknown, free])?.id).toBe('a/tiny-mini:free')
    expect(pickHelperModel([unknown])?.id).toBe('gpt-4.1-mini')
  })

  it('skips small-context, image-output and special-purpose models', () => {
    const picked = pickHelperModel([
      chat('tiny/flash-8k', 0.01, 0.01, { contextLength: 8192 }),
      chat('google/gemini-2.5-flash-image', 0.3, 2.5, { outputModalities: ['image', 'text'] }),
      chat('nvidia/nemotron-content-safety', 0.01, 0.01),
      chat('openai/gpt-4o-mini-search-preview', 0.01, 0.01),
      chat('openrouter/auto', 0.01, 0.01),
      chat('anthropic/claude-haiku-5.5', 0.1, 0.5),
    ])
    expect(picked?.id).toBe('anthropic/claude-haiku-5.5')
  })

  it('accepts xAI fast models and prefers non-reasoning', () => {
    const picked = pickHelperModel([
      model({ provider: 'xai', id: 'grok-3-mini', supportsReasoning: true, pricing: { inputPerMTok: 0.3, outputPerMTok: 0.5 } }),
      model({ provider: 'xai', id: 'grok-4-fast-non-reasoning', pricing: { inputPerMTok: 0.2, outputPerMTok: 0.5 }, createdAt: 1 }),
      model({ provider: 'xai', id: 'grok-4-1-fast-non-reasoning', pricing: { inputPerMTok: 0.2, outputPerMTok: 0.5 }, createdAt: 2 }),
      model({ provider: 'xai', id: 'grok-4.3', pricing: { inputPerMTok: 1.25, outputPerMTok: 2.5 } }),
    ])
    expect(picked?.id).toBe('grok-4-1-fast-non-reasoning')
  })

  it('never picks the multi-agent variant', () => {
    const picked = pickHelperModel([
      model({ provider: 'xai', id: 'grok-4.20-multi-agent-0309', pricing: { inputPerMTok: 0.1, outputPerMTok: 0.1 } }),
      model({ provider: 'xai', id: 'grok-4.3', pricing: { inputPerMTok: 1.25, outputPerMTok: 2.5 } }),
    ])
    expect(picked?.id).toBe('grok-4.3')
  })
})
