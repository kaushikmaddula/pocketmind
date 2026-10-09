import { describe, expect, it } from 'vitest'
import { effectiveEffort, effortOptions, pickDefaultModelKey, providerOfKey, shortModelName, withCost } from '../modelSelection'

const models = [
  { key: 'openai:dall-e-3', kind: 'image' as const },
  { key: 'openai:gpt-4o', kind: 'chat' as const },
  { key: 'xai:grok-4', kind: 'chat' as const },
]

describe('pickDefaultModelKey', () => {
  it('prefers the default model, then recents, then the first chat model', () => {
    expect(pickDefaultModelKey({ defaultModelKey: 'xai:grok-4', recentModelKeys: ['openai:gpt-4o'] }, models)).toBe('xai:grok-4')
    expect(pickDefaultModelKey({ defaultModelKey: 'gone:model', recentModelKeys: ['gone:x', 'openai:gpt-4o'] }, models)).toBe('openai:gpt-4o')
    expect(pickDefaultModelKey({ recentModelKeys: [] }, models)).toBe('openai:gpt-4o')
  })

  it('returns undefined with no models', () => {
    expect(pickDefaultModelKey({ defaultModelKey: 'openai:gpt-4o', recentModelKeys: [] }, [])).toBeUndefined()
  })
})

describe('model naming', () => {
  it('extracts the provider from a key', () => {
    expect(providerOfKey('openrouter:anthropic/claude-sonnet-4')).toBe('openrouter')
    expect(providerOfKey('nope:x')).toBeUndefined()
    expect(providerOfKey(undefined)).toBeUndefined()
  })

  it('shortens names', () => {
    expect(shortModelName({ name: 'Anthropic: Claude Sonnet 4.5' })).toBe('Claude Sonnet 4.5')
    expect(shortModelName({ name: 'GPT-4o' })).toBe('GPT-4o')
    expect(shortModelName(undefined, 'openrouter:meta-llama/llama-3.3-70b')).toBe('llama-3.3-70b')
  })
})

describe('withCost', () => {
  const pricing = { inputPerMTok: 2, outputPerMTok: 10 }

  it('keeps provider-reported cost', () => {
    expect(withCost({ inputTokens: 10, costUsd: 0.5 }, { kind: 'chat', pricing })).toEqual({ inputTokens: 10, costUsd: 0.5 })
  })

  it('estimates from catalog pricing', () => {
    expect(withCost({ inputTokens: 1000, outputTokens: 500 }, { kind: 'chat', pricing })?.costUsd).toBeCloseTo(0.007)
    expect(withCost({ outputTokens: 5 }, { kind: 'chat', free: true })?.costUsd).toBe(0)
    expect(withCost(undefined, { kind: 'image', pricing: { perImage: 0.04 } }, 2)?.costUsd).toBeCloseTo(0.08)
  })

  it('leaves usage alone when pricing is unknown', () => {
    expect(withCost({ inputTokens: 5 }, { kind: 'chat' })).toEqual({ inputTokens: 5 })
    expect(withCost(undefined, { kind: 'chat', pricing })).toBeUndefined()
  })
})

describe('reasoning effort', () => {
  it('offers only the levels the model accepts, plus default', () => {
    expect(effortOptions(undefined)).toEqual(['default', 'low', 'medium', 'high'])
    expect(effortOptions({ reasoningEfforts: ['high', 'low'] })).toEqual(['default', 'low', 'high'])
  })

  it('drops efforts the model would reject', () => {
    const limited = { supportsReasoning: true, reasoningEfforts: ['high' as const] }
    expect(effectiveEffort(limited, 'high')).toBe('high')
    expect(effectiveEffort(limited, 'low')).toBeUndefined()
    expect(effectiveEffort({ supportsReasoning: false }, 'high')).toBeUndefined()
    expect(effectiveEffort({ supportsReasoning: true }, 'medium')).toBe('medium')
  })
})
