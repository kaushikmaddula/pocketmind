import { afterEach, describe, expect, it, vi } from 'vitest'
import { readUrl } from '../../src/tools/read-url'
import { webFetch } from '../../src/tools/web-fetch'
import { dohRoute, fakeCtx, fakeFetch, fakeModels, makePdf } from './helpers'

afterEach(() => vi.unstubAllGlobals())

const longArticle = `<html><head><title>Guide to Goa</title></head><body><article><h1>Guide to Goa</h1>
${Array.from({ length: 60 }, (_, i) => `<h2>Section ${i}</h2><p>${i === 41 ? 'The Dudhsagar waterfall entry fee is ₹400 per jeep seat in the monsoon season. ' : ''}${'Beaches, food and markets of North and South Goa. '.repeat(12)}</p>`).join('')}
</article></body></html>`

describe('readUrl routing', () => {
  it('reads HTML as markdown', async () => {
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['news.example', () => new Response(longArticle, { headers: { 'content-type': 'text/html; charset=utf-8' } })]]))
    const r = await readUrl(fakeCtx(), 'https://news.example/goa')
    expect(r.kind).toBe('html')
    expect(r.title).toBe('Guide to Goa')
    expect(r.text).toContain('## Section 41')
    expect(r.via).toBe('direct')
  })

  it('reads PDFs page by page', async () => {
    const pdf = makePdf(['First page about premiums', 'Second page about claims'])
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['files.example', () => new Response(pdf, { headers: { 'content-type': 'application/pdf' } })]]))
    const r = await readUrl(fakeCtx(), 'https://files.example/policy.pdf')
    expect(r.kind).toBe('pdf')
    expect(r.pages).toEqual(['First page about premiums', 'Second page about claims'])
  })

  it('pretty-prints JSON', async () => {
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['api.example', () => Response.json({ a: 1, b: [1, 2] })]]))
    const r = await readUrl(fakeCtx(), 'https://api.example/data')
    expect(r.kind).toBe('json')
    expect(r.text).toBe('{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}')
  })

  it('passes plain text through', async () => {
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['raw.example', () => new Response('line1\nline2', { headers: { 'content-type': 'text/plain' } })]]))
    expect((await readUrl(fakeCtx(), 'https://raw.example/robots.txt')).text).toBe('line1\nline2')
  })

  it('routes YouTube links to the transcript reader', async () => {
    vi.stubGlobal(
      'fetch',
      fakeFetch([
        [
          'youtubei/v1/player',
          () =>
            Response.json({
              videoDetails: { title: 'Budget 2026 explained', author: 'Finance Channel', lengthSeconds: '600' },
              captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=x', languageCode: 'en' }] } },
            }),
        ],
        ['api/timedtext', () => Response.json({ events: [{ tStartMs: 0, segs: [{ utf8: 'Welcome' }] }, { tStartMs: 65_000, segs: [{ utf8: 'Income tax slabs changed' }] }] })],
      ]),
    )
    const r = await readUrl(fakeCtx(), 'https://youtu.be/abcdefghijk')
    expect(r.kind).toBe('youtube')
    expect(r.title).toBe('Budget 2026 explained')
    expect(r.text).toContain('[1:05] Income tax slabs changed')
    expect(r.segments?.length).toBe(2)
  })

  it('falls back to a video model when YouTube refuses captions (short videos only)', async () => {
    vi.stubGlobal(
      'fetch',
      fakeFetch([
        ['youtubei/v1/player', () => new Response('', { status: 403 })],
        ['youtube.com/watch', (url) => new Response(`<script>var x = {"lengthSeconds":"${url.includes('long0000000') ? 7200 : 300}"}</script>`)],
        ['oembed', () => Response.json({ title: 'Short talk' })],
      ]),
    )
    const ctx = fakeCtx({ models: fakeModels((req) => (JSON.stringify(req.messages).includes('video_url') ? '[0:00] Hello there\n\n[0:30] Second part' : 'x')) })
    const r = await readUrl(ctx, 'https://youtu.be/short000000')
    expect(r.text).toContain('[0:30] Second part')
    expect(r.segments).toEqual([{ startSec: 0, text: 'Hello there' }, { startSec: 30, text: 'Second part' }])
    expect(r.notes[0]).toMatch(/transcribed by google\/gemini/)
    const long = await readUrl(ctx, 'https://youtu.be/long0000000')
    expect(long.text).toMatch(/No transcript is available/)
    expect(ctx.models.calls.length).toBe(1)
  })

  it('blocks private addresses before any request', async () => {
    const f = fakeFetch([])
    vi.stubGlobal('fetch', f)
    await expect(readUrl(fakeCtx(), 'http://169.254.169.254/latest/meta-data')).rejects.toThrow(/Blocked/)
    expect(f.calls.length).toBe(0)
  })

  it('caches results for repeat reads', async () => {
    const f = fakeFetch([dohRoute(), ['cache.example', () => new Response('<html><body><p>' + 'cached text '.repeat(50) + '</p></body></html>', { headers: { 'content-type': 'text/html' } })]])
    vi.stubGlobal('fetch', f)
    const ctx = fakeCtx()
    await readUrl(ctx, 'https://cache.example/')
    const pageCalls = f.calls.filter((c) => c.url.includes('cache.example/')).length
    const again = await readUrl(ctx, 'https://cache.example/')
    expect(again.via).toBe('cache')
    expect(f.calls.filter((c) => c.url.includes('cache.example/')).length).toBe(pageCalls)
  })

  it('reports HTTP errors on near-empty pages', async () => {
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['gone.example', () => new Response('<html><title>Not found</title><body>404</body></html>', { status: 404, headers: { 'content-type': 'text/html' } })]]))
    await expect(readUrl(fakeCtx(), 'https://gone.example/x')).rejects.toThrow(/HTTP 404/)
  })
})

describe('web_fetch tool output', () => {
  it('cuts long pages to the passages that answer the question', async () => {
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['news.example', () => new Response(longArticle, { headers: { 'content-type': 'text/html' } })]]))
    const res = await webFetch.run({ url: 'https://news.example/goa', question: 'Dudhsagar waterfall entry fee' }, fakeCtx())
    expect(res.content.length).toBeLessThanOrEqual(8000)
    expect(res.content).toContain('₹400 per jeep seat')
    expect(res.content).toContain('most relevant to')
    expect(res.citations?.[0]?.url).toBe('https://news.example/goa')
  })

  it('pages through long content without a question', async () => {
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['news.example', () => new Response(longArticle, { headers: { 'content-type': 'text/html' } })]]))
    const ctx = fakeCtx()
    const p1 = await webFetch.run({ url: 'https://news.example/goa' }, ctx)
    expect(p1.content).toMatch(/\[Part 1 of (\d+)\. Call web_fetch with part=2/)
    expect(p1.content).toContain('Sections:')
    const p2 = await webFetch.run({ url: 'https://news.example/goa', part: 2 }, ctx)
    expect(p2.content).toMatch(/\[Part 2 of/)
    expect(p2.content).not.toEqual(p1.content)
  })

  it('reads a PDF page range', async () => {
    const pdf = makePdf(['Page A text', 'Page B text', 'Page C text'])
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['files.example', () => new Response(pdf, { headers: { 'content-type': 'application/pdf' } })]]))
    const res = await webFetch.run({ url: 'https://files.example/a.pdf', pages: '2-3' }, fakeCtx())
    expect(res.content).toContain('--- Page 2 ---\nPage B text')
    expect(res.content).not.toContain('Page A text')
    expect(res.content).toContain('[Pages 2–3 of 3]')
  })

  it('uses Browser Rendering when the page needs JavaScript (when bound)', async () => {
    vi.stubGlobal('fetch', fakeFetch([dohRoute(), ['spa.example', () => new Response('<html><body><div id="root"></div></body></html>', { headers: { 'content-type': 'text/html' } })]]))
    vi.doMock('../../src/tools/util/browser', () => ({
      renderPage: async () => ({ url: 'https://spa.example/', title: 'SPA', html: `<html><head><title>SPA app</title></head><body><main><p>${'Rendered content. '.repeat(40)}</p></main></body></html>` }),
    }))
    vi.resetModules()
    const { readUrl: freshRead } = await import('../../src/tools/read-url')
    const ctx = fakeCtx()
    ctx.env.BROWSER = {} as Fetcher
    const r = await freshRead(ctx, 'https://spa.example/')
    expect(r.via).toBe('browser')
    expect(r.text).toContain('Rendered content.')
    vi.doUnmock('../../src/tools/util/browser')
  })
})
