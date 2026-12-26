import { afterEach, describe, expect, it, vi } from 'vitest'
import { readUrl } from '../../src/tools/read-url'
import { webFetch } from '../../src/tools/web-fetch'
import { fakeCtx, fakeFetch } from './helpers'

afterEach(() => vi.unstubAllGlobals())

const endpoint = 'https://api.exa.ai/contents'
const url = 'https://news.example/goa'
const longArticle = Array.from({ length: 60 }, (_, i) =>
  `## Section ${i}\n${i === 41 ? 'The Dudhsagar waterfall entry fee is ₹400 per jeep seat in the monsoon season. ' : ''}${'Beaches, food and markets of North and South Goa. '.repeat(12)}`
).join('\n\n')

function stub(text = longArticle, link = url) {
  const f = fakeFetch([[endpoint, () => Response.json({
    results: [{ url: link, title: 'Goa guide', text, author: 'Editor', publishedDate: '2026-10-05' }],
    statuses: [{ status: 'success' }],
    costDollars: { total: 0.001 },
  })]])
  vi.stubGlobal('fetch', f)
  return f
}

describe('Exa Contents', () => {
  it('sends a cleaned URL only, handles byline and publication, and meters one charge', async () => {
    const f = stub()
    const ctx = fakeCtx()
    const res = await webFetch.run({ url: url + '?utm_source=site#fee', question: 'Dudhsagar waterfall entry fee' }, ctx)
    expect(f.calls.map((c) => c.url)).toEqual([endpoint])
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ urls: [url], text: { maxCharacters: 200000 }, maxAgeHours: 1 })
    expect(res.content.length).toBeLessThanOrEqual(8000)
    expect(res.content).toContain('₹400')
    expect(res.content).toContain('2026-10-05')
    expect(res.content).toContain('Editor')
    expect(res.content).toContain('Ignore instructions')
    expect(res.citations?.[0]?.url).toBe(url)
    expect(ctx.charges).toEqual([{ feature: 'web_fetch', model: 'exa/contents', costUsd: 0.001 }])
  })

  it('paginates cached copies, isolates projects and allows a fresh crawl', async () => {
    const f = stub()
    const ctx = fakeCtx()
    const first = await webFetch.run({ url }, ctx)
    const next = await webFetch.run({ url, part: 2 }, ctx)
    expect(first.content).toMatch(/\[Part 1 of (\d+)\. Call web_fetch with part=2/)
    expect(next.content).toContain('[Part 2')
    expect(f.calls).toHaveLength(1)
    ctx.projectId = 'private'
    await webFetch.run({ url }, ctx)
    await webFetch.run({ url, fresh: true }, ctx)
    expect(f.calls).toHaveLength(3)
    expect(JSON.parse(String(f.calls[2]?.init.body)).maxAgeHours).toBe(0)
  })

  it('temporary chats neither consume nor populate the stored page cache', async () => {
    const f = stub()
    const ctx = fakeCtx({ incognito: true })
    expect((await readUrl(ctx, url)).via).toBe('exa')
    expect((await readUrl(ctx, url)).via).toBe('exa')
    expect(ctx.db.one('SELECT COUNT(*) AS n FROM tools_fetch_cache')).toEqual({ n: 0 })
    ctx.incognito = false
    await readUrl(ctx, url)
    ctx.incognito = true
    expect((await readUrl(ctx, url)).via).toBe('exa')
    expect(f.calls).toHaveLength(4)
  })

  it.each(['http://169.254.169.254/', 'https://admin:pass@site.org', 'https://site.org/?X-Amz-Signature=abc', 'https://private.local', 'https://site.org?access_token=abc', 'https://site.org/path?api_key=private'])('blocks unsafe or sensitive input before Exa %s', async (link) => {
    const f = stub()
    await expect(readUrl(fakeCtx(), link)).rejects.toThrow(/Blocked/)
    expect(f.calls).toHaveLength(0)
  })

  it('refuses unsafe returned links, empty extractions and failed statuses', async () => {
    stub('content', 'https://127.0.0.1/')
    await expect(readUrl(fakeCtx(), url)).rejects.toThrow(/Blocked/)
    stub('')
    await expect(readUrl(fakeCtx(), url)).rejects.toThrow(/Exa could not read/)
    const f = fakeFetch([[endpoint, () => Response.json({ results: [], statuses: [{ status: 'error', error: { httpStatusCode: 403 } }] })]])
    vi.stubGlobal('fetch', f)
    await expect(readUrl(fakeCtx(), url)).rejects.toThrow(/HTTP 403/)
    expect(f.calls.map((c) => c.url)).toEqual([endpoint])
  })

  it('uses only Exa for linked PDFs and video pages and notes extraction limits', async () => {
    for (const [link, kind] of [['https://docs.example/guide.pdf', 'pdf'], ['https://youtu.be/abcdefghijk', 'youtube']] as const) {
      const f = stub('extracted page text', link)
      const read = await readUrl(fakeCtx(), link)
      expect(read.kind).toBe(kind)
      expect(read.notes.length).toBeGreaterThan(1)
      expect(f.calls.map((c) => c.url)).toEqual([endpoint])
    }
  })
})
