import { afterEach, describe, expect, it, vi } from 'vitest'
import { computeCost, sumUsage, withCost } from '@/lib/cost'
import type { ModelPricing } from '@/lib/types'
import { parseCompatUsage } from '../chatCompletions'
import { streamChat } from '../index'
import { normalizeOpenRouterModel } from '../openrouter'
import { parseResponsesUsage } from '../responses'
import { xaiChatDraft } from '../xai'
import { mockFetch, model, sseData, sseResponse } from './helpers'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('computeCost', () => {
  const priced = { pricing: { inputPerMTok: 3, outputPerMTok: 15 } }

  it('prices tokens per million', () => {
    expect(computeCost(priced, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(3)
    expect(computeCost(priced, { inputTokens: 1200, outputTokens: 800 })).toBe(0.0156)
  })

  it('is 0 for free models and undefined when pricing or usage is unknown', () => {
    expect(computeCost({ free: true }, { inputTokens: 10 })).toBe(0)
    expect(computeCost({}, { inputTokens: 10 })).toBeUndefined()
    expect(computeCost(priced, {})).toBeUndefined()
    expect(computeCost({ pricing: { inputPerMTok: 1 } }, { inputTokens: 10, outputTokens: 10 })).toBeUndefined()
    expect(computeCost({ pricing: { inputPerMTok: 1 } }, { inputTokens: 10, outputTokens: 0 })).toBe(0.00001)
  })

  it('uses per-image pricing for generated images', () => {
    expect(computeCost({ pricing: { perImage: 0.04 } }, {}, 2)).toBe(0.08)
    expect(computeCost({ pricing: { perImage: 0.04, inputPerMTok: 5, outputPerMTok: 40 } }, { inputTokens: 10, outputTokens: 1000 }, 1)).toBe(0.04)
    expect(computeCost({ pricing: { inputPerMTok: 5, outputPerMTok: 40 } }, { inputTokens: 10, outputTokens: 1000 }, 1)).toBe(0.04005)
  })

  it('prefers provider-reported cost', () => {
    expect(withCost(priced, { inputTokens: 1_000_000 }, 0.5)).toEqual({ inputTokens: 1_000_000, costUsd: 0.5 })
    expect(withCost(priced, { inputTokens: 1_000_000 })).toEqual({ inputTokens: 1_000_000, costUsd: 3 })
    expect(withCost({}, { inputTokens: 1 })).toEqual({ inputTokens: 1 })
  })

  it('adds per-call tool fees to computed (not provider-reported) cost', () => {
    expect(withCost(priced, { inputTokens: 1_000_000 }, undefined, 0, 0.02)).toEqual({ inputTokens: 1_000_000, costUsd: 3.02 })
    expect(withCost(priced, { inputTokens: 1_000_000 }, 0.5, 0, 0.02)).toEqual({ inputTokens: 1_000_000, costUsd: 0.5 })
    expect(withCost({ free: true }, { inputTokens: 10 }, undefined, 0, 0.01)).toEqual({ inputTokens: 10, costUsd: 0.01 })
    expect(withCost({}, { inputTokens: 10 }, undefined, 0, 0.01)).toEqual({ inputTokens: 10 })
  })

  it('prices cached reads and cache writes at their own rates', () => {
    const cachePriced = { pricing: { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 } }
    // 200k plain + 600k cached + 200k written = 0.6 + 0.18 + 0.75
    expect(computeCost(cachePriced, { inputTokens: 1_000_000, cachedInputTokens: 600_000, cacheWriteTokens: 200_000, outputTokens: 0 })).toBe(1.53)
    expect(withCost(cachePriced, { inputTokens: 1_000_000, cachedInputTokens: 1_000_000 })).toMatchObject({ costUsd: 0.3 })
    // unknown cache rates fall back to the input rate
    expect(computeCost(priced, { inputTokens: 1_000_000, cachedInputTokens: 900_000 })).toBe(3)
    // provider-reported cost still wins
    expect(withCost(cachePriced, { inputTokens: 1_000_000, cachedInputTokens: 1_000_000 }, 0.25).costUsd).toBe(0.25)
  })

  it('sums usage', () => {
    expect(sumUsage([{ inputTokens: 1, costUsd: 0.1 }, undefined, { inputTokens: 2, outputTokens: 5, costUsd: 0.2 }])).toEqual({
      inputTokens: 3,
      outputTokens: 5,
      costUsd: 0.3,
    })
  })
})

describe('parseCompatUsage', () => {
  it('reads OpenRouter usage with cost', () => {
    expect(parseCompatUsage({ prompt_tokens: 194, completion_tokens: 2, total_tokens: 196, cost: 0.95 })).toEqual({
      usage: { inputTokens: 194, outputTokens: 2 },
      costUsd: 0.95,
    })
  })

  it('folds xAI reasoning tokens into output and converts ticks', () => {
    expect(
      parseCompatUsage({
        prompt_tokens: 32,
        completion_tokens: 9,
        total_tokens: 151,
        completion_tokens_details: { reasoning_tokens: 110 },
        cost_in_usd_ticks: 1_000_000_000,
      }),
    ).toEqual({ usage: { inputTokens: 32, outputTokens: 119, reasoningTokens: 110 }, costUsd: 0.1 })
  })

  it('reads cached and cache-write tokens', () => {
    expect(
      parseCompatUsage({ prompt_tokens: 10339, completion_tokens: 60, prompt_tokens_details: { cached_tokens: 10318, cache_write_tokens: 0 }, cost: 0.01 }),
    ).toEqual({ usage: { inputTokens: 10339, outputTokens: 60, cachedInputTokens: 10318 }, costUsd: 0.01 })
    expect(parseResponsesUsage({ input_tokens: 2000, output_tokens: 5, input_tokens_details: { cached_tokens: 1024, cache_write_tokens: 512 } })).toEqual({
      usage: { inputTokens: 2000, outputTokens: 5, cachedInputTokens: 1024, cacheWriteTokens: 512 },
    })
  })

  it('keeps OpenAI-style totals where completion already includes reasoning', () => {
    expect(
      parseCompatUsage({ prompt_tokens: 10, completion_tokens: 50, total_tokens: 60, completion_tokens_details: { reasoning_tokens: 40 } }),
    ).toEqual({ usage: { inputTokens: 10, outputTokens: 50, reasoningTokens: 40 } })
  })
})

describe('cache pricing', () => {
  it('reads OpenRouter input_cache_read / input_cache_write', () => {
    const m = normalizeOpenRouterModel({
      id: 'anthropic/claude-haiku-5.5',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0.0000001', completion: '0.0000005', input_cache_read: '0.00000001', input_cache_write: '0.000000125' },
    })
    expect(m?.pricing).toEqual({ inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 })
  })

  it('reads xAI cached_prompt_text_token_price, ignoring 0', () => {
    expect(xaiChatDraft({ id: 'grok-4.3', prompt_text_token_price: 12500, cached_prompt_text_token_price: 2000, completion_text_token_price: 25000 })?.pricing).toEqual({
      inputPerMTok: 1.25,
      outputPerMTok: 2.5,
      cacheReadPerMTok: 0.2,
    })
    expect(xaiChatDraft({ id: 'grok-4', prompt_text_token_price: 20000, cached_prompt_text_token_price: 0, completion_text_token_price: 100000 })?.pricing).toEqual({
      inputPerMTok: 2,
      outputPerMTok: 10,
    })
  })

  it('computes OpenAI cost with cached-input pricing (OpenAI reports no cost)', async () => {
    const pricing: ModelPricing = { inputPerMTok: 0.25, outputPerMTok: 2, cacheReadPerMTok: 0.025 }
    const m = model({ provider: 'openai', id: 'gpt-5-mini', pricing })
    mockFetch(() =>
      sseResponse(
        sseData(
          [
            { type: 'response.output_text.delta', delta: 'Hi' },
            { type: 'response.completed', response: { usage: { input_tokens: 100_000, output_tokens: 1000, input_tokens_details: { cached_tokens: 80_000 } } } },
          ],
          false,
        ),
      ),
    )
    const result = await streamChat({ model: m, apiKey: 'sk-a', messages: [{ role: 'user', content: 'x' }], cacheKey: 'c1' }, { onText() {} })
    // 20k × 0.25 + 80k × 0.025 + 1k × 2 = 0.005 + 0.002 + 0.002
    expect(result.usage).toEqual({ inputTokens: 100_000, outputTokens: 1000, cachedInputTokens: 80_000, costUsd: 0.009 })
  })
})
