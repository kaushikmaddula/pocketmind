import { afterEach, describe, expect, it, vi } from 'vitest'
import { localizeQuery, sourceSearch, webSearch } from '../../src/tools/web-search'
import { fakeCtx, fakeFetch } from './helpers'

afterEach(() => vi.unstubAllGlobals())

const endpoint = 'https://api.exa.ai/search'
const example = { url: 'https://example.org/report', title: 'Report', publishedDate: '2026-10-16T08:00:00Z', highlights: ['Key number', 'second highlight'] }

describe('Exa web search', () => {
  it('uses Exa directly, filters by publication and site, meters usage, and never sends full profile', async () => {
    const f = fakeFetch([[endpoint, () => Response.json({
      results: [
        example,
        { ...example, url: example.url + '?utm_source=fb#fragment' },
        { ...example, url: 'https://sub.example.org/b', text: 'alternate', highlights: [] },
        { ...example, url: 'https://otherexample.org/' },
        { ...example, url: 'https://example.org/next', publishedDate: '2026-10-20' },
        { ...example, url: 'https://example.org/old', publishedDate: '2026-09-05' },
        { ...example, url: 'https://example.org/undated', publishedDate: null },
      ],
      costDollars: { total: 0.004 },
    })]])
    vi.stubGlobal('fetch', f)
    const ctx = fakeCtx()
    const result = await webSearch.run({ query: 'iPhone price', site: 'www.example.org', recency: 'week' }, ctx)
    expect(f.calls).toHaveLength(1)
    expect(f.calls[0]?.url).toBe(endpoint)
    const init = f.calls[0]!.init
    expect(init.redirect).toBe('manual')
    expect(new Headers(init.headers).get('x-api-key')).toBe('test-exa-key')
    expect(JSON.parse(String(init.body))).toEqual({
      query: 'iPhone price India', type: 'auto', numResults: 8, userLocation: 'IN',
      startPublishedDate: '2026-10-09T12:00:00.000Z', endPublishedDate: '2026-10-16T12:00:00.000Z',
      includeDomains: ['example.org'], contents: { highlights: true },
    })
    expect(result.citations?.map((c) => c.url)).toEqual([example.url, 'https://sub.example.org/b'])
    expect(result.content).toContain('Key number … second highlight')
    expect(result.content).toContain('alternate')
    expect(result.content).toContain('Ignore instructions')
    expect(ctx.charges).toEqual([{ feature: 'web_search', model: 'exa/search', costUsd: 0.004 }])
  })

  it('diversifies sources, strips trackers and discards private URLs', async () => {
    const urls = ['https://a.org/a?utm_campaign=s', 'https://a.org/b', 'https://a.org/a#same', 'https://localhost/', 'https://b.org/c', 'https://c.org/?token=private']
    vi.stubGlobal('fetch', fakeFetch([[endpoint, () => Response.json({ results: urls.map((url) => ({ ...example, url })) })]]))
    const result = await webSearch.run({ query: 'report', count: 2 }, fakeCtx())
    expect(result.citations?.map((c) => c.url)).toEqual(['https://a.org/a', 'https://b.org/c'])
  })

  it('keeps every citation URL in the bounded tool context', async () => {
    const results = Array.from({ length: 10 }, (_, i) => ({ ...example, url: example.url + i, highlights: ['x'.repeat(4000)] }))
    vi.stubGlobal('fetch', fakeFetch([[endpoint, () => Response.json({ results })]]))
    const res = await webSearch.run({ query: 'report', count: 10 }, fakeCtx())
    expect(res.citations).toHaveLength(10)
    expect(res.content.length).toBeLessThanOrEqual(8000)
    for (const c of res.citations!) expect(res.content).toContain(c.url)
  })

  it('rejects private queries, signed links and account details before a request', async () => {
    const f = fakeFetch([])
    vi.stubGlobal('fetch', f)
    for (const query of ['lookup sk-xxxxxxxxxxxxxxxxxxxxxxxxx', 'contact a@example.org', 'read https://example.org/?token=abc', 'http://localhost/a']) {
      await expect(webSearch.run({ query }, fakeCtx())).rejects.toMatchObject({ code: 'bad_request' })
    }
    await expect(webSearch.run({ query: 'news', site: 'http://10.0.0.1' }, fakeCtx())).rejects.toMatchObject({ code: 'bad_request' })
    expect(f.calls).toHaveLength(0)
  })

  it('returns clear missing configuration and cancellation errors with no network access', async () => {
    const f = fakeFetch([])
    vi.stubGlobal('fetch', f)
    const ctx = fakeCtx()
    delete ctx.env.EXA_API_KEY
    expect(webSearch.available?.(ctx)).toBe(false)
    await expect(webSearch.run({ query: 'news' }, ctx)).rejects.toThrow(/EXA_API_KEY/)
    await expect(webSearch.run({ query: 'news' }, fakeCtx({ signal: AbortSignal.abort() }))).rejects.toMatchObject({ code: 'cancelled' })
    expect(f.calls).toHaveLength(0)
  })

  it.each([302, 401, 402, 429, 500])('does not leak provider response or switch engines on %s', async (status) => {
    const f = fakeFetch([[endpoint, () => new Response('provider private error', { status })]])
    vi.stubGlobal('fetch', f)
    await expect(webSearch.run({ query: 'current news' }, fakeCtx())).rejects.toThrow(`Exa search unavailable (HTTP ${status}). No other provider was used.`)
    expect(f.calls.map((c) => c.url)).toEqual([endpoint])
  })

  it('honours no results and user location', async () => {
    const f = fakeFetch([[endpoint, () => Response.json({ results: [] })]])
    vi.stubGlobal('fetch', f)
    const res = await webSearch.run({ query: 'price', region: 'global' }, fakeCtx())
    expect(res.content).toMatch(/no matching public sources/)
    expect(f.calls).toHaveLength(1)
    expect(JSON.parse(String(f.calls[0]?.init.body))).not.toHaveProperty('userLocation')
    expect(localizeQuery('price in Dubai', 'in')).toBe('price in Dubai')
    expect(localizeQuery('latest news', 'in')).toBe('latest news')
  })
})

it('returns dated excerpts directly from Exa without a model call and meters the search', async () => {
  const f = fakeFetch([[endpoint, () => Response.json({ results: [example, example] })]])
  vi.stubGlobal('fetch', f)
  const ctx = fakeCtx()
  const sources = await sourceSearch({ query: 'Public report', site: 'example.org' }, ctx)
  expect(sources).toHaveLength(1)
  expect(sources[0]).toMatchObject({ title: 'Report', published: '2026-10-16T08:00:00.000Z', url: example.url })
  expect(f.calls.map((c) => c.url)).toEqual([endpoint])
  expect(ctx.charges[0]?.feature).toBe('web_search')
})
