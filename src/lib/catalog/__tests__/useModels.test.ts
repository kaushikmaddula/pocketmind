import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { jsonResponse, mockFetch } from '@/lib/providers/__tests__/helpers'
import { updateSettings } from '@/lib/settings'
import { cancelIdleRefresh, LAUNCH_DELAY_MS } from '../autoRefresh'
import { useModel, useModels } from '../index'
import { fingerprintKeys } from '../fingerprint'
import { resetPublicCatalogCache } from '../publicCatalog'
import { STALE_MS } from '../refresh'

beforeEach(async () => {
  resetPublicCatalogCache()
  await db.models.clear()
  await db.meta.clear()
  await db.settings.clear()
})

afterEach(() => {
  // unmount first: a still-mounted hook would react to the next test's db reset with a real refresh
  cleanup()
  cancelIdleRefresh()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function openaiOnly(url: string): Response {
  if (url === 'https://api.openai.com/v1/models') return jsonResponse({ data: [{ id: 'gpt-4o-mini', created: 1 }, { id: 'o3', created: 2 }] })
  return jsonResponse({ data: [] })
}

describe('useModels', () => {
  it('refreshes in the background when the cache is empty and exposes live models', async () => {
    const keys = { openai: 'sk-test-0123456789abcdef' }
    await updateSettings({ keys })
    const calls = mockFetch(openaiOnly)
    const { result } = renderHook(() => useModels())
    await waitFor(() => expect(result.current.models.map((m) => m.key)).toEqual(['openai:gpt-4o-mini', 'openai:o3']))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.errors).toEqual({})
    expect(calls.filter((c) => c.url === 'https://api.openai.com/v1/models')).toHaveLength(1)
    expect((await db.meta.get('catalog'))?.keysFingerprint).toBe(fingerprintKeys(keys))
  })

  it('does not refresh a fresh cache with matching keys', async () => {
    const keys = { openai: 'sk-test-fresh-0123456789' }
    await updateSettings({ keys })
    await db.models.put({
      key: 'openai:gpt-4.1',
      provider: 'openai',
      id: 'gpt-4.1',
      name: 'GPT-4.1',
      inputModalities: ['text'],
      outputModalities: ['text'],
      supportsReasoning: false,
      supportsTools: true,
      kind: 'chat',
    })
    await db.meta.put({ id: 'catalog', fetchedAt: Date.now(), keysFingerprint: fingerprintKeys(keys) })
    const calls = mockFetch(openaiOnly)
    const { result } = renderHook(() => useModels())
    await waitFor(() => expect(result.current.models.map((m) => m.key)).toEqual(['openai:gpt-4.1']))
    await new Promise((r) => setTimeout(r, 20))
    expect(calls).toHaveLength(0)
  })

  it('defers refreshing a stale but populated cache to idle time', async () => {
    const keys = { openai: 'sk-test-stale-0123456789' }
    await updateSettings({ keys })
    await db.models.put({
      key: 'openai:gpt-4.1',
      provider: 'openai',
      id: 'gpt-4.1',
      name: 'GPT-4.1',
      inputModalities: ['text'],
      outputModalities: ['text'],
      supportsReasoning: false,
      supportsTools: true,
      kind: 'chat',
    })
    await db.meta.put({ id: 'catalog', fetchedAt: Date.now() - STALE_MS - 1, keysFingerprint: fingerprintKeys(keys) })
    const idle: (() => void)[] = []
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => idle.push(cb))
    // past the launch delay already, so the test doesn't depend on how long this worker has been running
    vi.spyOn(performance, 'now').mockReturnValue(LAUNCH_DELAY_MS)
    const calls = mockFetch(openaiOnly)
    const { result } = renderHook(() => useModels())
    await waitFor(() => expect(result.current.models.map((m) => m.key)).toEqual(['openai:gpt-4.1']))
    await waitFor(() => expect(idle).toHaveLength(1))
    expect(calls).toHaveLength(0)
    idle[0]!()
    await waitFor(() => expect(result.current.models.map((m) => m.key)).toEqual(['openai:gpt-4o-mini', 'openai:o3']))
    expect(calls.filter((c) => c.url === 'https://api.openai.com/v1/models')).toHaveLength(1)
  })

  it('useModel looks up one model live', async () => {
    const { result } = renderHook(() => useModel('xai:grok-4'))
    expect(result.current).toBeUndefined()
    await db.models.put({
      key: 'xai:grok-4',
      provider: 'xai',
      id: 'grok-4',
      name: 'Grok 4',
      inputModalities: ['text'],
      outputModalities: ['text'],
      supportsReasoning: true,
      supportsTools: true,
      kind: 'chat',
    })
    await waitFor(() => expect(result.current?.name).toBe('Grok 4'))
  })
})
