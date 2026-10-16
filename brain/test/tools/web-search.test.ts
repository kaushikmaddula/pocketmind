import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanExaContent, localizeQuery, parseDdgHtml, parseSonar, webSearch } from '../../src/tools/web-search'
import { fakeCtx, fakeFetch } from './helpers'

const exaResponse = (anns: { url: string; title: string; content: string }[]) =>
  Response.json({
    model: 'google/gemini-2.5-flash-lite',
    choices: [{ message: { content: 'x', annotations: anns.map((a) => ({ type: 'url_citation', url_citation: a })) } }],
    usage: { prompt_tokens: 1200, completion_tokens: 1, cost: 0.007 },
  })

const ddgHtml = `
<div class="result results_links results_links_deep result--ad "><a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=amazon.in">Ad</a><a class="result__snippet">Buy now</a></div>
<div class="result results_links results_links_deep web-result "><h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.gadgets360.com%2Fiphone-17-price-in-india&amp;rut=abc">iPhone 17 Price in India &amp; Specs</a></h2>
<a class="result__snippet" href="x">The <b>iPhone 17</b> starts at ₹82,900 in India.</a></div>
<div class="result results_links results_links_deep web-result "><h2><a rel="nofollow" class="result__a" href="https://www.reddit.com/r/india/comments/1/iphone">Reddit thread</a></h2>
<a class="result__snippet" href="x">Discussion about prices</a></div>`

afterEach(() => vi.unstubAllGlobals())

describe('helpers', () => {
  it('localizeQuery adds India to shopping queries only', () => {
    expect(localizeQuery('iPhone 17 price', 'in')).toBe('iPhone 17 price India')
    expect(localizeQuery('iPhone 17 price in Dubai', 'in')).toBe('iPhone 17 price in Dubai')
    expect(localizeQuery('history of the printing press', 'in')).toBe('history of the printing press')
    expect(localizeQuery('iPhone 17 price', 'us')).toBe('iPhone 17 price')
  })
  it('cleanExaContent strips the metadata header but keeps the date', () => {
    const c = cleanExaContent('# Title\n\n...\n\nAuthor: X\nPublished: 2026-10-16T08:40:00+00:00\nSource: bcci.tv\n\nReal body text here.', 'Title')
    expect(c.published).toBe('2026-10-16T08:40:00+00:00')
    expect(c.text).toBe('Real body text here.')
  })
  it('parseDdgHtml skips ads and decodes redirect links', () => {
    const hits = parseDdgHtml(ddgHtml)
    expect(hits.map((h) => h.url)).toEqual(['https://www.gadgets360.com/iphone-17-price-in-india', 'https://www.reddit.com/r/india/comments/1/iphone'])
    expect(hits[0]?.title).toBe('iPhone 17 Price in India & Specs')
    expect(hits[0]?.snippet).toBe('The iPhone 17 starts at ₹82,900 in India.')
  })
})

describe('web_search tool', () => {
  it('uses Exa results, charges usage, returns citations', async () => {
    const f = fakeFetch([
      [
        'openrouter.ai',
        (_u, init) => {
          const body = JSON.parse(String(init.body))
          expect(body.plugins[0]).toMatchObject({ id: 'web', engine: 'exa' })
          expect(body.max_tokens).toBe(1)
          return exaResponse([
            { url: 'https://www.bcci.tv/news/a', title: 'Arshdeep doubtful', content: 'Published: 2026-10-16T08:40:00Z\nArshdeep Singh sustained a blow to the shoulder; Bhuvneshwar Kumar added.' },
            { url: 'https://www.cricinfo.com/story/b', title: 'Ind vs WI 5th T20I', content: 'Published: 2026-10-16T09:21:00Z\nThe series decider is in Bengaluru.' },
            { url: 'https://www.espn.in/c', title: 'Preview', content: 'Preview text' },
          ])
        },
      ],
    ])
    vi.stubGlobal('fetch', f)
    const ctx = fakeCtx()
    const res = await webSearch.run({ query: 'India cricket news', count: 5 }, ctx)
    expect(res.content).toContain('[1] Arshdeep doubtful')
    expect(res.content).toContain('bcci.tv · 2026-10-16')
    expect(res.citations?.length).toBe(3)
    expect(ctx.charges).toEqual([{ feature: 'web_search', model: 'google/gemini-2.5-flash-lite', costUsd: 0.007 }])
  })

  it('falls back to DuckDuckGo when Exa fails', async () => {
    const f = fakeFetch([
      ['openrouter.ai', () => Response.json({ error: { message: 'upstream down' } }, { status: 502 })],
      [
        'html.duckduckgo.com',
        (_u, init) => {
          const form = new URLSearchParams(String(init.body))
          expect(form.get('kl')).toBe('in-en')
          expect(form.get('df')).toBe('w')
          return new Response(ddgHtml)
        },
      ],
    ])
    vi.stubGlobal('fetch', f)
    const res = await webSearch.run({ query: 'iphone 17 price', recency: 'week' }, fakeCtx())
    expect(res.content).toContain('via DuckDuckGo')
    expect(res.content).toContain('searched as "iphone 17 price India"')
    expect(res.citations?.[0]?.url).toBe('https://www.gadgets360.com/iphone-17-price-in-india')
  })

  it('applies site and recency filters to Exa results and tops up from DuckDuckGo, then Sonar', async () => {
    const f = fakeFetch([
      [
        'openrouter.ai',
        (_u, init) =>
          JSON.parse(String(init.body)).model === 'perplexity/sonar'
            ? Response.json({
                choices: [{ message: { content: '1. **Sonar pick** — https://www.reddit.com/r/sonar — 2026-10-14 — A recent thread.[1]\n\n2. **Elsewhere** — https://elsewhere.com/x — Not on reddit.' } }],
                usage: { cost: 0.006 },
              })
            : exaResponse([
            { url: 'https://www.reddit.com/r/x', title: 'Fresh reddit', content: 'Published: 2026-10-15T00:00:00Z\nfresh' },
            { url: 'https://www.reddit.com/r/old', title: 'Old reddit', content: 'Published: 2024-01-01T00:00:00Z\nold' },
            { url: 'https://other.com/x', title: 'Other site', content: 'Published: 2026-10-15T00:00:00Z\nother' },
          ]),
      ],
      ['html.duckduckgo.com', () => new Response(ddgHtml)],
    ])
    vi.stubGlobal('fetch', f)
    const res = await webSearch.run({ query: 'iphone', site: 'reddit.com', recency: 'week' }, fakeCtx())
    expect(res.content).toContain('Fresh reddit')
    expect(res.content).not.toContain('Old reddit')
    expect(res.content).not.toContain('Other site')
    expect(res.content).toContain('Reddit thread') // DDG top-up, also reddit.com
    expect(res.content).toContain('Sonar pick') // third engine fills the last slot
    expect(res.content).toContain('via Exa + DuckDuckGo + Perplexity Sonar')
    expect(res.content).not.toContain('gadgets360')
    expect(res.content).not.toContain('Elsewhere')
  })

  it('parseSonar reads the numbered list and falls back to citations', () => {
    const live =
      '1. **Buy iPhone 17** — https://www.apple.com/in/shop/buy-iphone/iphone-17 — *Publication date not shown.* Apple’s India store lists the iPhone 17 starting at **₹99,900**.[1]\n\n' +
      '2. **Apple iPhone 17 (Black, 256 GB) - Flipkart** — https://www.flipkart.com/apple-iphone-17-black-256-gb/p/itm6eb — *Publication date not shown.* Flipkart lists it at **₹82,900**.[3]'
    const hits = parseSonar(live, [])
    expect(hits).toEqual([
      { title: 'Buy iPhone 17', url: 'https://www.apple.com/in/shop/buy-iphone/iphone-17', snippet: 'Apple’s India store lists the iPhone 17 starting at ₹99,900.', published: undefined, engine: 'sonar' },
      { title: 'Apple iPhone 17 (Black, 256 GB) - Flipkart', url: 'https://www.flipkart.com/apple-iphone-17-black-256-gb/p/itm6eb', snippet: 'Flipkart lists it at ₹82,900.', published: undefined, engine: 'sonar' },
    ])
    expect(parseSonar('no list here', [{ url: 'https://a.example/', title: 'A' }])[0]).toMatchObject({ url: 'https://a.example/', title: 'A' })
    const prose = parseSonar('Apple lists the iPhone 17 from **₹99,900**.[1] Flipkart sells it for ₹82,900.[2][1] Other text.', [
      { url: 'https://www.apple.com/in/iphone/', title: 'www.apple.com › in › shopBuy iPhone 17' },
      { url: 'https://www.flipkart.com/x', title: 'Flipkart' },
    ])
    expect(prose[0]).toMatchObject({ title: 'Buy iPhone 17', snippet: 'Apple lists the iPhone 17 from ₹99,900. Flipkart sells it for ₹82,900.' })
    expect(prose[1]?.snippet).toBe('Flipkart sells it for ₹82,900.')
  })

  it('reports a clear error when every engine fails', async () => {
    vi.stubGlobal('fetch', fakeFetch([['openrouter.ai', () => new Response('nope', { status: 500 })], ['duckduckgo', () => new Response('<div class="anomaly-modal">', { status: 202 })]]))
    const res = await webSearch.run({ query: 'x' }, fakeCtx())
    expect(res.isError).toBe(true)
    expect(res.content).toMatch(/Web search failed/)
  })

  it('has a precise schema and a step title', () => {
    expect(webSearch.parameters).toMatchObject({ required: ['query'] })
    expect(webSearch.title?.({ query: 'RBI repo rate' })).toBe('Searching the web for “RBI repo rate”')
  })
})
