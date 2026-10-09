import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import fixture from '@/lib/providers/__tests__/fixtures/openrouter-models.json'
import { jsonResponse, mockFetch } from '@/lib/providers/__tests__/helpers'
import { fnv1a } from '@/lib/providers/hash'
import { finalizeModel } from '@/lib/providers/listing'
import { listOpenAIDrafts, openAIReasoningEfforts, openAIWebSearchHeuristic } from '@/lib/providers/openai'
import { normalizeOpenRouterModels, type OpenRouterRawModel } from '@/lib/providers/openrouter'
import { listXaiDrafts, xaiWebSearchHeuristic } from '@/lib/providers/xai'
import { refreshCatalog } from '../index'
import { buildOpenRouterIndex, enrichDraft } from '../enrich'
import { CATALOG_SCHEMA, fingerprintKeys } from '../fingerprint'
import { resetPublicCatalogCache } from '../publicCatalog'
import { isCatalogStale } from '../refresh'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('supportsWebSearch', () => {
  it('OpenRouter: every chat model (web plugin), never image-only models', () => {
    const models = normalizeOpenRouterModels(fixture.data)
    for (const m of models) expect(m.supportsWebSearch, m.id).toBe(m.kind === 'chat')
    expect(models.find((m) => m.id === 'openai/gpt-image-2.5-flare')?.supportsWebSearch).toBe(false)
    expect(models.find((m) => m.id === 'google/gemini-2.5-flash-image')?.supportsWebSearch).toBe(true)
  })

  it('OpenAI: only models whose docs list the web_search tool', () => {
    for (const id of ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-2025-04-14', 'o3', 'o3-pro', 'o4-mini', 'gpt-5', 'gpt-5-nano', 'gpt-5-chat-latest', 'gpt-5.1-codex', 'gpt-5.5', 'gpt-5.5-pro', 'gpt-6-astra']) {
      expect(openAIWebSearchHeuristic(id), id).toBe(true)
    }
    for (const id of ['gpt-4.1-nano', 'gpt-4-turbo', 'gpt-4', 'gpt-3.5-turbo', 'chatgpt-4o-latest', 'o1', 'o1-pro', 'o3-mini', 'codex-mini-latest', 'gpt-4.5-preview']) {
      expect(openAIWebSearchHeuristic(id), id).toBe(false)
    }
  })

  it('xAI: Grok 4 family chat models only', () => {
    expect(xaiWebSearchHeuristic('grok-4.3')).toBe(true)
    expect(xaiWebSearchHeuristic('grok-4.20-0309-non-reasoning')).toBe(true)
    expect(xaiWebSearchHeuristic('grok-4-1-fast-reasoning')).toBe(true)
    expect(xaiWebSearchHeuristic('grok-3-mini')).toBe(false)
    expect(xaiWebSearchHeuristic('grok-build-0.1')).toBe(false)
    expect(xaiWebSearchHeuristic('grok-imagine-image')).toBe(false)
  })

  it('is not borrowed from the OpenRouter entry during enrichment', () => {
    const index = buildOpenRouterIndex(fixture.data as OpenRouterRawModel[])
    const nano = finalizeModel(enrichDraft({ key: 'openai:gpt-4.1-nano', provider: 'openai', id: 'gpt-4.1-nano', kind: 'chat' }, index))
    expect(nano.supportsWebSearch).toBe(false)
    const mini = finalizeModel(enrichDraft({ key: 'openai:gpt-4o-mini', provider: 'openai', id: 'gpt-4o-mini', kind: 'chat' }, index))
    expect(mini).toMatchObject({ contextLength: 128000, supportsWebSearch: true })
  })
})

describe('reasoningEfforts', () => {
  it('OpenAI: documented Pro subsets only', () => {
    expect(openAIReasoningEfforts('gpt-5-pro')).toEqual(['high'])
    expect(openAIReasoningEfforts('gpt-5-pro-2025-10-06')).toEqual(['high'])
    expect(openAIReasoningEfforts('gpt-5.2-pro')).toEqual(['medium', 'high'])
    expect(openAIReasoningEfforts('gpt-5.5-pro')).toEqual(['medium', 'high'])
    expect(openAIReasoningEfforts('gpt-5.5')).toBeUndefined()
    expect(openAIReasoningEfforts('o3-pro')).toBeUndefined()
  })

  it('OpenAI listing carries both flags', async () => {
    mockFetch(() => jsonResponse({ data: [{ id: 'gpt-5-pro' }, { id: 'o3-mini' }, { id: 'gpt-image-1' }] }))
    const [pro, mini, image] = (await listOpenAIDrafts('sk-x')).map(finalizeModel)
    expect(pro).toMatchObject({ supportsWebSearch: true, supportsReasoning: true, reasoningEfforts: ['high'] })
    expect(mini).toMatchObject({ supportsWebSearch: false })
    expect(mini?.reasoningEfforts).toBeUndefined()
    expect(image).toMatchObject({ kind: 'image', supportsWebSearch: false })
  })

  it('xAI: subsets from /language-models capabilities, full sets left open', async () => {
    mockFetch((url) => {
      if (url.endsWith('/language-models')) {
        return jsonResponse({
          models: [
            { id: 'grok-4.3', output_modalities: ['text'], capabilities: { reasoning_effort: ['none', 'low', 'medium', 'high', 'xhigh'] } },
            { id: 'grok-4.20-multi-agent-0309', output_modalities: ['text'], capabilities: { reasoning_effort: ['low', 'high', 'xhigh'] } },
            { id: 'grok-3-mini', output_modalities: ['text'], capabilities: { reasoning_effort: ['low', 'high'] } },
            { id: 'grok-4.20-0309-non-reasoning', output_modalities: ['text'], capabilities: { reasoning_effort: [] } },
          ],
        })
      }
      if (url.endsWith('/image-generation-models')) return jsonResponse({ models: [{ id: 'grok-imagine-image', image_price: 200000000 }] })
      return jsonResponse({ data: [] })
    })
    const models = (await listXaiDrafts('xai-k')).map(finalizeModel)
    const byId = (id: string) => models.find((m) => m.id === id)
    expect(byId('grok-4.3')).toMatchObject({ supportsReasoning: true, supportsWebSearch: true })
    expect(byId('grok-4.3')?.reasoningEfforts).toBeUndefined()
    expect(byId('grok-4.20-multi-agent-0309')).toMatchObject({ reasoningEfforts: ['low', 'high'], supportsWebSearch: true })
    expect(byId('grok-3-mini')).toMatchObject({ reasoningEfforts: ['low', 'high'], supportsWebSearch: false })
    expect(byId('grok-4.20-0309-non-reasoning')).toMatchObject({ supportsReasoning: false, supportsWebSearch: true })
    expect(byId('grok-4.20-0309-non-reasoning')?.reasoningEfforts).toBeUndefined()
    expect(byId('grok-imagine-image')).toMatchObject({ kind: 'image', supportsWebSearch: false })
  })
})

describe('catalog schema', () => {
  beforeEach(async () => {
    resetPublicCatalogCache()
    await db.models.clear()
    await db.meta.clear()
  })

  it('folds the schema version into the fingerprint so v1 caches refresh once', () => {
    const keys = { openai: 'sk-a' }
    const v1 = fnv1a(['openrouter=', 'openai=sk-a', 'xai='].join('\n'))
    expect(CATALOG_SCHEMA).toBeGreaterThanOrEqual(2)
    expect(fingerprintKeys(keys)).not.toBe(v1)
    expect(isCatalogStale({ fetchedAt: Date.now(), keysFingerprint: v1 }, fingerprintKeys(keys))).toBe(true)
  })

  it('persists the flags on refresh', async () => {
    mockFetch((url) => {
      if (url.startsWith('https://openrouter.ai/api/v1/models')) return jsonResponse(fixture)
      if (url === 'https://api.openai.com/v1/models') return jsonResponse({ data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4.1-nano' }] })
      return jsonResponse({ error: 'not found' }, 404)
    })
    await refreshCatalog({ openrouter: 'sk-or-v1-test', openai: 'sk-test-openai' })
    expect((await db.models.get('openai:gpt-4o-mini'))?.supportsWebSearch).toBe(true)
    expect((await db.models.get('openai:gpt-4.1-nano'))?.supportsWebSearch).toBe(false)
    expect((await db.models.get('openrouter:anthropic/claude-haiku-5.5'))?.supportsWebSearch).toBe(true)
  })
})
