import { beforeEach, describe, expect, it } from 'vitest'
import type { ApiKeys, ModelInfo, ProviderId } from '@/lib/types'
import { isComparable, loadSavedSelection, MAX_SLOTS, pickInitialModels, saveSelection } from '../selection'

function m(provider: ProviderId, id: string, extra: Partial<ModelInfo> = {}): ModelInfo {
  return {
    key: `${provider}:${id}`,
    provider,
    id,
    name: id,
    inputModalities: ['text'],
    outputModalities: ['text'],
    supportsReasoning: false,
    supportsTools: true,
    kind: 'chat',
    ...extra,
  }
}

const catalog = [
  m('openrouter', 'a'),
  m('openrouter', 'b'),
  m('openrouter', 'c'),
  m('openrouter', 'draw', { kind: 'image', outputModalities: ['image'] }),
  m('openai', 'gpt'),
  m('openai', 'gpt-mini'),
  m('xai', 'grok'),
]
const allKeys: ApiKeys = { openrouter: 'sk-or-1', openai: 'sk-1', xai: 'xai-1' }

const keysOf = (models: ModelInfo[]) => models.map((x) => x.key)
const base = { models: catalog, keys: allKeys, favorites: [] as string[], recents: [] as string[] }

describe('isComparable', () => {
  it('needs a chat model and a key for its provider', () => {
    expect(isComparable(m('openai', 'gpt'), { openai: 'sk' })).toBe(true)
    expect(isComparable(m('openai', 'gpt'), { openai: '  ' })).toBe(false)
    expect(isComparable(m('xai', 'grok'), { openai: 'sk' })).toBe(false)
    expect(isComparable(m('openai', 'img', { kind: 'image' }), { openai: 'sk' })).toBe(false)
  })
})

describe('pickInitialModels', () => {
  it('prefers favorites, then recents, distinct', () => {
    const picks = pickInitialModels({ ...base, favorites: ['openai:gpt'], recents: ['openai:gpt', 'xai:grok', 'openrouter:a'] })
    expect(keysOf(picks)).toEqual(['openai:gpt', 'xai:grok'])
  })

  it('skips models without a key, image models and unknown keys', () => {
    const picks = pickInitialModels({
      ...base,
      keys: { openai: 'sk-1' },
      favorites: ['xai:grok', 'openrouter:draw', 'openai:gone', 'openai:gpt-mini'],
      recents: ['openai:gpt'],
    })
    expect(keysOf(picks)).toEqual(['openai:gpt-mini', 'openai:gpt'])
  })

  it('falls back to the default model, then the first models (one per provider first)', () => {
    expect(keysOf(pickInitialModels({ ...base, defaultKey: 'openai:gpt-mini' }))).toEqual(['openai:gpt-mini', 'openrouter:a'])
    expect(keysOf(pickInitialModels(base))).toEqual(['openrouter:a', 'openai:gpt'])
    expect(keysOf(pickInitialModels({ ...base, keys: { openrouter: 'sk-or' } }))).toEqual(['openrouter:a', 'openrouter:b'])
  })

  it('restores a saved selection of two or more usable models, up to four', () => {
    const saved = ['xai:grok', 'openrouter:c', 'openai:gpt', 'openrouter:b', 'openrouter:a']
    const picks = pickInitialModels({ ...base, saved, favorites: ['openai:gpt-mini'] })
    expect(keysOf(picks)).toEqual(saved.slice(0, MAX_SLOTS))
  })

  it('tops up a saved selection that lost models', () => {
    const picks = pickInitialModels({ ...base, keys: { openai: 'sk-1' }, saved: ['xai:grok', 'openai:gpt-mini'], recents: ['openai:gpt'] })
    expect(keysOf(picks)).toEqual(['openai:gpt-mini', 'openai:gpt'])
  })

  it('returns what it can when fewer than two models are usable', () => {
    expect(keysOf(pickInitialModels({ ...base, keys: { xai: 'xai-1' } }))).toEqual(['xai:grok'])
    expect(pickInitialModels({ ...base, keys: {} })).toEqual([])
  })
})

describe('saved selection', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips through localStorage', () => {
    saveSelection(['openai:gpt', 'xai:grok'])
    expect(loadSavedSelection()).toEqual(['openai:gpt', 'xai:grok'])
  })

  it('ignores missing or corrupt data', () => {
    expect(loadSavedSelection()).toEqual([])
    localStorage.setItem('pocketmind.compare.models', '{nope')
    expect(loadSavedSelection()).toEqual([])
    localStorage.setItem('pocketmind.compare.models', JSON.stringify(['openai:gpt', 3, null]))
    expect(loadSavedSelection()).toEqual(['openai:gpt'])
  })
})
