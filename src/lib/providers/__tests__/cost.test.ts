import { describe, expect, it } from 'vitest'
import { computeCost, sumUsage, withCost } from '@/lib/cost'
import { parseCompatUsage } from '../chatCompletions'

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

  it('keeps OpenAI-style totals where completion already includes reasoning', () => {
    expect(
      parseCompatUsage({ prompt_tokens: 10, completion_tokens: 50, total_tokens: 60, completion_tokens_details: { reasoning_tokens: 40 } }),
    ).toEqual({ usage: { inputTokens: 10, outputTokens: 50, reasoningTokens: 40 } })
  })
})
