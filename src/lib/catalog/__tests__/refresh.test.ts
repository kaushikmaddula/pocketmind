import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import fixture from '@/lib/providers/__tests__/fixtures/openrouter-models.json'
import { jsonResponse, mockFetch } from '@/lib/providers/__tests__/helpers'
import type { ModelInfo } from '@/lib/types'
import { getModel, refreshCatalog } from '../index'
import { fingerprintKeys } from '../fingerprint'
import { resetPublicCatalogCache } from '../publicCatalog'
import { getCatalogStatus, isCatalogStale, sortModels, STALE_MS } from '../refresh'

const OPENAI_KEY = 'sk-test-openai-0123456789'
const OR_KEY = 'sk-or-v1-test0123456789'

let openaiFails = false

function handler(url: string): Response {
  if (url.startsWith('https://openrouter.ai/api/v1/models')) return jsonResponse(fixture)
  if (url === 'https://api.openai.com/v1/models') {
    if (openaiFails) return jsonResponse({ error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } }, 401)
    return jsonResponse({ data: [{ id: 'gpt-4o-mini', created: 1 }, { id: 'gpt-4o-mini-2024-07-18', created: 1 }, { id: 'whisper-1', created: 1 }] })
  }
  return jsonResponse({ error: 'not found' }, 404)
}

beforeEach(async () => {
  openaiFails = false
  resetPublicCatalogCache()
  await db.models.clear()
  await db.meta.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('refreshCatalog', () => {
  it('lists, enriches and persists models for configured providers', async () => {
    const calls = mockFetch(handler)
    const models = await refreshCatalog({ openrouter: OR_KEY, openai: OPENAI_KEY })
    expect(models.filter((m) => m.provider === 'openrouter')).toHaveLength(8)
    const mini = models.find((m) => m.key === 'openai:gpt-4o-mini')
    expect(mini).toMatchObject({ name: 'GPT-4o-mini', contextLength: 128000, pricing: { inputPerMTok: 0.15, outputPerMTok: 0.6 } })
    expect(models.some((m) => m.key === 'openai:gpt-4o-mini-2024-07-18')).toBe(false)
    expect(models.map((m) => m.provider)).toEqual([...models.map((m) => m.provider)].sort((a, b) => ['openrouter', 'openai', 'xai'].indexOf(a) - ['openrouter', 'openai', 'xai'].indexOf(b)))
    expect(await getModel('openai:gpt-4o-mini')).toEqual(mini)
    expect(await db.models.count()).toBe(models.length)
    // public catalog fetched without a key
    const publicCall = calls.find((c) => c.url.startsWith('https://openrouter.ai/api/v1/models?'))
    expect(publicCall).toBeDefined()
    expect((publicCall?.init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined()
  })

  it('writes a one-way fingerprint and no raw keys to meta', async () => {
    mockFetch(handler)
    await refreshCatalog({ openai: OPENAI_KEY })
    const meta = await db.meta.get('catalog')
    expect(meta?.keysFingerprint).toBe(fingerprintKeys({ openai: OPENAI_KEY }))
    expect(JSON.stringify(meta)).not.toContain(OPENAI_KEY)
    expect(meta?.keysFingerprint).toMatch(/^[0-9a-f]{16}$/)
  })

  it('keeps old rows for a provider whose refresh failed and reports the error', async () => {
    mockFetch(handler)
    await refreshCatalog({ openrouter: OR_KEY, openai: OPENAI_KEY })
    const before = await db.models.where('provider').equals('openai').count()
    expect(before).toBeGreaterThan(0)
    openaiFails = true
    const models = await refreshCatalog({ openrouter: OR_KEY, openai: `${OPENAI_KEY}x` })
    expect(models.filter((m) => m.provider === 'openai')).toHaveLength(before)
    expect(getCatalogStatus().errors.openai).toMatch(/OpenAI rejected the API key/)
    expect(getCatalogStatus().errors.openrouter).toBeUndefined()
    const meta = await db.meta.get('catalog')
    // the failed provider is excluded so the next mount retries it
    expect(meta?.keysFingerprint).not.toBe(fingerprintKeys({ openrouter: OR_KEY, openai: `${OPENAI_KEY}x` }))
  })

  it('removes rows for providers that are no longer configured', async () => {
    mockFetch(handler)
    await refreshCatalog({ openrouter: OR_KEY, openai: OPENAI_KEY })
    const models = await refreshCatalog({ openai: OPENAI_KEY })
    expect(models.every((m) => m.provider === 'openai')).toBe(true)
    expect(await db.models.where('provider').equals('openrouter').count()).toBe(0)
    await refreshCatalog({})
    expect(await db.models.count()).toBe(0)
  })

  it('dedupes concurrent refreshes for the same keys', async () => {
    const calls = mockFetch(handler)
    const [a, b] = await Promise.all([refreshCatalog({ openai: OPENAI_KEY }), refreshCatalog({ openai: OPENAI_KEY })])
    expect(a).toEqual(b)
    expect(calls.filter((c) => c.url === 'https://api.openai.com/v1/models')).toHaveLength(1)
    expect(getCatalogStatus().loading).toBe(false)
  })

  it('still lists OpenAI models when the public catalog is unreachable', async () => {
    mockFetch((url) => (url.startsWith('https://openrouter.ai') ? jsonResponse({}, 503) : handler(url)))
    const models = await refreshCatalog({ openai: OPENAI_KEY })
    expect(models.map((m) => m.key)).toEqual(['openai:gpt-4o-mini'])
    expect(models[0]).toMatchObject({ name: 'GPT-4o Mini', inputModalities: ['text', 'image', 'file'] })
  })
})

describe('staleness and sorting', () => {
  it('is stale when missing, older than 6h, or keys changed', () => {
    const fp = fingerprintKeys({ openai: 'a' })
    const now = 1_000_000_000
    expect(isCatalogStale(null, fp, now)).toBe(true)
    expect(isCatalogStale({ fetchedAt: now - 1000, keysFingerprint: fp }, fp, now)).toBe(false)
    expect(isCatalogStale({ fetchedAt: now - STALE_MS - 1, keysFingerprint: fp }, fp, now)).toBe(true)
    expect(isCatalogStale({ fetchedAt: now, keysFingerprint: fingerprintKeys({ openai: 'b' }) }, fp, now)).toBe(true)
  })

  it('sorts openrouter → openai → xai, then by name', () => {
    const m = (provider: ModelInfo['provider'], name: string) =>
      ({ key: `${provider}:${name}`, provider, id: name, name, inputModalities: ['text'], outputModalities: ['text'], supportsReasoning: false, supportsTools: false, kind: 'chat' }) as ModelInfo
    const sorted = sortModels([m('xai', 'Grok'), m('openai', 'b'), m('openrouter', 'Zed'), m('openai', 'A'), m('openrouter', 'alpha')])
    expect(sorted.map((x) => x.key)).toEqual(['openrouter:alpha', 'openrouter:Zed', 'openai:A', 'openai:b', 'xai:Grok'])
  })
})
