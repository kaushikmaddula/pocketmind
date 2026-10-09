import { describe, expect, it } from 'vitest'
import fixture from '@/lib/providers/__tests__/fixtures/openrouter-models.json'
import { finalizeModel, type DraftModel } from '@/lib/providers/listing'
import type { OpenRouterRawModel } from '@/lib/providers/openrouter'
import { buildOpenRouterIndex, enrichDraft, enrichmentCandidates } from '../enrich'

const index = buildOpenRouterIndex(fixture.data as OpenRouterRawModel[])

const openai = (id: string, kind: DraftModel['kind'] = 'chat'): DraftModel => ({ key: `openai:${id}`, provider: 'openai', id, kind })

describe('buildOpenRouterIndex', () => {
  it('indexes base entries only', () => {
    expect(index.has('openai/gpt-4o-mini')).toBe(true)
    expect(index.has('openai/gpt-4o-mini:batch')).toBe(false)
    expect(index.has('liquid/lfm-2.5-2.6b:free')).toBe(false)
  })
})

describe('enrichmentCandidates', () => {
  it('tries the id, aliases, the undated alias and dotted versions', () => {
    expect(enrichmentCandidates(openai('gpt-4o-mini-2024-07-18')).map((c) => c.id)).toEqual(['gpt-4o-mini-2024-07-18', 'gpt-4o-mini'])
    const xai: DraftModel = { key: 'xai:grok-4-1-fast-reasoning', provider: 'xai', id: 'grok-4-1-fast-reasoning', kind: 'chat', aliases: ['grok-4-1-fast-latest'] }
    expect(enrichmentCandidates(xai)).toEqual([
      { id: 'grok-4-1-fast-reasoning', exact: true },
      { id: 'grok-4-1-fast-latest', exact: true },
      { id: 'grok-4-1-fast', exact: true },
      { id: 'grok-4.1-fast-reasoning', exact: true },
      { id: 'grok-4.1-fast-latest', exact: true },
      { id: 'grok-4.1-fast', exact: true },
    ])
  })
})

describe('enrichDraft', () => {
  it('fills OpenAI metadata from the matching openai/<id> entry', () => {
    const m = finalizeModel(enrichDraft(openai('gpt-4o-mini'), index))
    expect(m).toMatchObject({
      key: 'openai:gpt-4o-mini',
      provider: 'openai',
      name: 'GPT-4o-mini',
      contextLength: 128000,
      inputModalities: ['text', 'image', 'file'],
      outputModalities: ['text'],
      pricing: { inputPerMTok: 0.15, outputPerMTok: 0.6 },
      supportsReasoning: false,
      supportsTools: true,
    })
    expect(m.description).toBeTruthy()
  })

  it('matches dated snapshots via the undated id', () => {
    const m = finalizeModel(enrichDraft(openai('gpt-5-mini-2025-08-07'), index))
    expect(m).toMatchObject({ name: 'GPT-5 Mini', supportsReasoning: true, contextLength: 400000 })
  })

  it('enriches image models with image-token pricing', () => {
    const m = finalizeModel(enrichDraft(openai('gpt-image-2.5-flare', 'image'), index))
    expect(m).toMatchObject({ kind: 'image', pricing: { inputPerMTok: 8, outputPerMTok: 30 }, outputModalities: ['image'], inputModalities: ['text'] })
  })

  it('keeps provider-reported fields and strips file input for xAI', () => {
    const draft: DraftModel = {
      key: 'xai:grok-4.3',
      provider: 'xai',
      id: 'grok-4.3',
      kind: 'chat',
      pricing: { inputPerMTok: 1, outputPerMTok: 2 },
      supportsReasoning: false,
    }
    const m = finalizeModel(enrichDraft(draft, index))
    expect(m).toMatchObject({
      name: 'Grok 4.3',
      pricing: { inputPerMTok: 1, outputPerMTok: 2 },
      supportsReasoning: false,
      inputModalities: ['text', 'image'],
      contextLength: 1000000,
    })
  })

  it('does not borrow the display name from an inexact (variant) match', () => {
    const draft: DraftModel = { key: 'xai:grok-4.3-reasoning', provider: 'xai', id: 'grok-4.3-reasoning', kind: 'chat' }
    const m = finalizeModel(enrichDraft(draft, index))
    expect(m.name).toBe('Grok 4.3 Reasoning')
    expect(m.contextLength).toBe(1000000)
    expect(m.supportsReasoning).toBe(true)
  })

  it('falls back to heuristics when nothing matches', () => {
    const m = finalizeModel(enrichDraft(openai('gpt-4.1-nano'), index))
    expect(m).toMatchObject({ name: 'GPT-4.1 Nano', inputModalities: ['text', 'image', 'file'], supportsReasoning: false })
    expect(m.pricing).toBeUndefined()
    const o3 = finalizeModel(enrichDraft(openai('o3'), new Map()))
    expect(o3).toMatchObject({ supportsReasoning: true, inputModalities: ['text', 'image', 'file'] })
    const gpt5 = finalizeModel(enrichDraft(openai('gpt-5.2'), new Map()))
    expect(gpt5.supportsReasoning).toBe(true)
  })
})
