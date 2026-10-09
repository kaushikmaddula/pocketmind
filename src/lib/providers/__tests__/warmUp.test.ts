import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetOriginUse } from '../http'
import { streamChat, warmUp } from '../index'
import { WARM_INTERVAL_MS } from '../warm'
import { jsonResponse, mockFetch, model, sseData, sseResponse } from './helpers'

beforeEach(() => {
  resetOriginUse()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-09T10:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('warmUp', () => {
  it('sends a key-less opaque HEAD to the provider origin', () => {
    const calls = mockFetch(() => new Response(null, { status: 404 }))
    warmUp('openai')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://api.openai.com/v1')
    expect(calls[0]?.init).toEqual({ method: 'HEAD', mode: 'no-cors', cache: 'no-store', credentials: 'omit' })
  })

  it('warms each origin at most once per 45 s', () => {
    const calls = mockFetch(() => new Response(null))
    warmUp('openrouter')
    warmUp('openrouter')
    warmUp('xai')
    expect(calls.map((c) => c.url)).toEqual(['https://openrouter.ai/api/v1', 'https://api.x.ai/v1'])
    vi.setSystemTime(Date.now() + WARM_INTERVAL_MS - 1)
    warmUp('openrouter')
    expect(calls).toHaveLength(2)
    vi.setSystemTime(Date.now() + 1)
    warmUp('openrouter')
    expect(calls).toHaveLength(3)
  })

  it('counts real requests as warm and shares their credentials mode', async () => {
    const calls = mockFetch(() => sseResponse(sseData([{ choices: [{ delta: { content: 'ok' } }] }])))
    await streamChat({ model: model({ provider: 'openrouter', id: 'a/b' }), apiKey: 'sk-or-secret', messages: [{ role: 'user', content: 'x' }] }, { onText() {} })
    expect(calls[0]?.init.credentials).toBe('omit')
    warmUp('openrouter')
    expect(calls).toHaveLength(1)
  })

  it('never throws and skips when offline', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    expect(() => warmUp('openai')).not.toThrow()
    const rejecting = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
    vi.stubGlobal('fetch', rejecting)
    resetOriginUse()
    expect(() => warmUp('openai')).not.toThrow()
    await Promise.resolve()
    resetOriginUse()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    warmUp('xai')
    expect(rejecting).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })

  it('never sends the key in a warm-up', () => {
    const calls = mockFetch(() => jsonResponse({}))
    warmUp('xai')
    expect(JSON.stringify(calls[0]?.init)).not.toMatch(/Bearer|Authorization|xai-/)
  })
})
