import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@/lib/types'
import { buildSections, filterModels, isFreeModel, limitRows } from '../filters'

function model(p: Partial<ModelInfo> & Pick<ModelInfo, 'provider' | 'id'>): ModelInfo {
  return {
    key: `${p.provider}:${p.id}`,
    name: p.id,
    inputModalities: ['text'],
    outputModalities: ['text'],
    supportsReasoning: false,
    supportsTools: false,
    kind: 'chat',
    ...p,
  }
}

const sonnet = model({
  provider: 'openrouter',
  id: 'anthropic/claude-sonnet-4.5',
  name: 'Anthropic: Claude Sonnet 4.5',
  inputModalities: ['text', 'image', 'file'],
  supportsReasoning: true,
  pricing: { inputPerMTok: 3, outputPerMTok: 15 },
})
const llamaFree = model({ provider: 'openrouter', id: 'meta-llama/llama-3.3-70b-instruct:free', name: 'Llama 3.3 70B (free)', free: true })
const gemmaZero = model({ provider: 'openrouter', id: 'google/gemma-3', name: 'Gemma 3', pricing: { inputPerMTok: 0, outputPerMTok: 0 } })
const gpt5 = model({ provider: 'openai', id: 'gpt-5', name: 'GPT-5', inputModalities: ['text', 'image'], supportsReasoning: true })
const gptImage = model({ provider: 'openai', id: 'gpt-image-1', name: 'GPT Image 1', outputModalities: ['image'], kind: 'image' })
const grok = model({ provider: 'xai', id: 'grok-4', name: 'Grok 4', supportsReasoning: true })
const all = [sonnet, llamaFree, gemmaZero, gpt5, gptImage, grok]

describe('filterModels', () => {
  it('returns the same array when nothing is active', () => {
    expect(filterModels(all, '  ', [])).toBe(all)
  })

  it('matches every term against name, id and provider, case-insensitively', () => {
    expect(filterModels(all, 'claude', [])).toEqual([sonnet])
    expect(filterModels(all, 'ANTHROPIC 4.5', [])).toEqual([sonnet])
    expect(filterModels(all, 'xai', [])).toEqual([grok])
    expect(filterModels(all, 'openai gpt', [])).toEqual([gpt5, gptImage])
    expect(filterModels(all, 'claude grok', [])).toEqual([])
  })

  it('combines filters with AND', () => {
    expect(filterModels(all, '', ['imageIn'])).toEqual([sonnet, gpt5])
    expect(filterModels(all, '', ['fileIn'])).toEqual([sonnet])
    expect(filterModels(all, '', ['reasoning', 'imageIn'])).toEqual([sonnet, gpt5])
    expect(filterModels(all, '', ['imageOut'])).toEqual([gptImage])
    expect(filterModels(all, '', ['free'])).toEqual([llamaFree, gemmaZero])
    expect(filterModels(all, 'gpt', ['reasoning'])).toEqual([gpt5])
  })

  it('treats zero-priced models as free', () => {
    expect(isFreeModel(gemmaZero)).toBe(true)
    expect(isFreeModel(sonnet)).toBe(false)
    expect(isFreeModel(grok)).toBe(false)
  })

  it('stays fast on a large catalog', () => {
    const big = Array.from({ length: 5000 }, (_, i) => model({ provider: 'openrouter', id: `vendor-${i}/model-${i}`, name: `Model ${i}` }))
    const t = performance.now()
    for (let i = 0; i < 20; i++) filterModels(big, `model ${i}`, ['imageIn'])
    expect(performance.now() - t).toBeLessThan(500)
  })
})

describe('buildSections', () => {
  it('shows favorites, then recents (minus favorites), then providers in order', () => {
    const sections = buildSections({
      models: all,
      query: '',
      filters: [],
      favoriteKeys: [grok.key, 'openai:gone'],
      recentKeys: [grok.key, gpt5.key],
    })
    expect(sections.map((s) => s.id)).toEqual(['favorites', 'recent', 'openrouter', 'openai', 'xai'])
    expect(sections[0]!.models).toEqual([grok])
    expect(sections[1]!.models).toEqual([gpt5])
    expect(sections[1]!.title).toBe('Recent')
    expect(sections.find((s) => s.id === 'xai')!.title).toBe('xAI (Grok)')
  })

  it('drops favorites/recent and empty providers while searching', () => {
    const sections = buildSections({ models: all, query: 'gpt', filters: [], favoriteKeys: [gpt5.key], recentKeys: [gpt5.key] })
    expect(sections).toEqual([{ id: 'openai', title: 'OpenAI', models: [gpt5, gptImage] }])
  })

  it('limitRows caps rows across sections and keeps the real total', () => {
    const sections = buildSections({ models: all, query: '', filters: [], favoriteKeys: [grok.key], recentKeys: [] })
    const limited = limitRows(sections, 3)
    expect(limited.map((s) => [s.id, s.models.length, s.total])).toEqual([
      ['favorites', 1, undefined],
      ['openrouter', 2, 3],
    ])
  })

  it('returns no sections when nothing matches', () => {
    expect(buildSections({ models: all, query: 'nope', filters: [], favoriteKeys: [], recentKeys: [] })).toEqual([])
  })
})
