/**
 * web_search, three engines in order (each only runs when the previous ones left fewer than 3 usable results):
 * 1. Exa via OpenRouter's web plugin, called with max_tokens=1 so we pay only for the search (~$0.007 for 5
 *    results) and read the raw results (title, URL, published date, page text) from the annotations.
 * 2. DuckDuckGo's HTML endpoint: free and keyless, native region/recency/site support — but it bot-blocks (HTTP 202)
 *    unpredictably, so it can't be the only fallback.
 * 3. Perplexity Sonar via OpenRouter: an independent index with India location bias; it writes the result list
 *    itself (~$0.006 a search).
 */
import { BrainError, type Tool, type ToolContext } from '../contracts'
import type { Citation } from '../../../shared/protocol'
import { openRouterChat } from './util/openrouter'
import { clip, domainOf, int, oneLine, selectRelevant, str } from './util/text'

/** cheap model that just carries the web plugin; it writes 1 token */
export const SEARCH_CARRIER_MODEL = 'google/gemini-2.5-flash-lite'

export type Recency = 'day' | 'week' | 'month' | 'year' | 'any'

export interface SearchHit {
  title: string
  url: string
  snippet: string
  published?: string
  engine: 'exa' | 'duckduckgo' | 'sonar'
}

export const SONAR_MODEL = 'perplexity/sonar'

export interface SearchOptions {
  count: number
  recency: Recency
  site?: string
  region: string
}

const RECENCY_DAYS: Record<Recency, number> = { day: 2, week: 8, month: 32, year: 366, any: Number.POSITIVE_INFINITY }

/** Adds "India" to shopping/local queries that don't name a place, so prices come back in ₹ from Indian stores. */
export function localizeQuery(query: string, region: string): string {
  if (region !== 'in') return query
  const local = /\b(price|prices|cost|buy|deal|deals|offer|sale|near me|store|shop|showroom|rs\.?|rupees?|launch date|availability|emi|on-road|salary|tax|gst|bank|visa|train|flight|weather)\b|₹/i
  const placed = /\b(india|indian|hyderabad|bangalore|bengaluru|mumbai|delhi|chennai|pune|kolkata|telangana|usa|us|uk|dubai|uae|europe|china|japan|global|worldwide)\b/i
  return local.test(query) && !placed.test(query) ? `${query} India` : query
}

function normUrl(u: string): string {
  try {
    const x = new URL(u)
    x.hash = ''
    for (const p of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/.test(p)) x.searchParams.delete(p)
    return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/$/, '')}${x.search}`
  } catch {
    return u
  }
}

function siteMatches(url: string, site?: string): boolean {
  if (!site) return true
  const host = domainOf(url).toLowerCase()
  const s = site.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')
  return host === s || host.endsWith(`.${s}`)
}

function withinRecency(published: string | undefined, recency: Recency, now: number): boolean {
  if (recency === 'any' || !published) return true
  const t = Date.parse(published)
  if (Number.isNaN(t)) return true
  return now - t <= RECENCY_DAYS[recency] * 86_400_000
}

/** Exa page text comes with a metadata header; keep the date, drop the boilerplate. */
export function cleanExaContent(content: string, title: string): { text: string; published?: string } {
  const published = /^Published:\s*(\S+)/m.exec(content)?.[1]
  const text = content
    .split('\n')
    .filter((l) => {
      const t = l.trim()
      if (!t || t === '...') return false
      if (/^(Author|Published|Source|Language|URL):/.test(t)) return false
      if (t.replace(/^#+\s*/, '') === title.trim()) return false
      return true
    })
    .join('\n')
  return { text, published }
}

export async function exaSearch(ctx: Pick<ToolContext, 'env' | 'signal' | 'chargeUsage'>, query: string, opts: SearchOptions): Promise<SearchHit[]> {
  const q = opts.site ? `${query} site:${opts.site}` : query
  const json = await openRouterChat(
    ctx,
    'web_search',
    {
      model: SEARCH_CARRIER_MODEL,
      // OpenRouter falls through to the next carrier if the first provider is down; the search is the same
      models: [SEARCH_CARRIER_MODEL, 'openai/gpt-4.1-nano'],
      plugins: [{ id: 'web', engine: 'exa', max_results: Math.min(10, opts.count + (opts.site || opts.recency !== 'any' ? 3 : 0)) }],
      messages: [{ role: 'user', content: q }],
      max_tokens: 1,
      temperature: 0,
    },
    { timeoutMs: 30_000 },
  )
  const anns = json.choices?.[0]?.message?.annotations ?? []
  const hits: SearchHit[] = []
  for (const a of anns) {
    const c = a.url_citation
    if (a.type !== 'url_citation' || !c?.url) continue
    const title = (c.title ?? domainOf(c.url)).trim()
    const { text, published } = cleanExaContent(c.content ?? '', title)
    const snippet = oneLine(selectRelevant(text, query, 900), 900)
    hits.push({ title, url: c.url, snippet, published, engine: 'exa' })
  }
  return hits
}

const DDG_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

const DDG_REGIONS: Record<string, string> = { in: 'in-en', us: 'us-en', uk: 'uk-en', gb: 'uk-en', ae: 'xa-en', sg: 'sg-en', au: 'au-en', ca: 'ca-en', global: 'wt-wt' }

const decodeHtml = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Parses html.duckduckgo.com results (organic only; ads are skipped). */
export function parseDdgHtml(html: string): SearchHit[] {
  const hits: SearchHit[] = []
  const blocks = html.split(/<div class="result results_links/).slice(1)
  for (const b of blocks) {
    if (/result--ad/.test(b.slice(0, 200))) continue
    const a = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(b)
    if (!a) continue
    let href = (a[1] ?? '').replace(/&amp;/g, '&')
    if (href.includes('duckduckgo.com/y.js') || href.includes('ad_domain=')) continue
    const uddg = /[?&]uddg=([^&]+)/.exec(href)?.[1]
    if (uddg) href = decodeURIComponent(uddg)
    if (href.startsWith('//')) href = `https:${href}`
    if (!/^https?:\/\//.test(href)) continue
    const snippet = decodeHtml(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/.exec(b)?.[1] ?? '')
    hits.push({ title: decodeHtml(a[2] ?? '') || domainOf(href), url: href, snippet, engine: 'duckduckgo' })
  }
  return hits
}

export async function ddgSearch(query: string, opts: SearchOptions, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<SearchHit[]> {
  const q = opts.site ? `${query} site:${opts.site}` : query
  const form = new URLSearchParams({ q, kl: DDG_REGIONS[opts.region] ?? 'wt-wt' })
  if (opts.recency !== 'any') form.set('df', opts.recency[0] as string)
  const timeout = AbortSignal.timeout(12_000)
  const res = await fetchImpl('https://html.duckduckgo.com/html/', {
    method: 'POST',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    // DDG's bot check rejects some header sets (an accept-language header, newer Chrome UAs) with HTTP 202; this one passes
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': DDG_UA },
    body: form.toString(),
  })
  const html = await res.text()
  if (!res.ok || /anomaly-modal|challenge-form|g-recaptcha/i.test(html)) {
    throw new BrainError('tool_error', `DuckDuckGo refused the search (HTTP ${res.status})`, true, 502)
  }
  return parseDdgHtml(html)
}

const SONAR_COUNTRY: Record<string, string> = { in: 'IN', us: 'US', uk: 'GB', gb: 'GB', ae: 'AE', sg: 'SG', au: 'AU', ca: 'CA' }

/**
 * Parses Sonar's numbered list ("1. **Title** — https://… — date. Excerpt [1]"). Falls back to the bare citations
 * when the model ignored the format.
 */
export function parseSonar(content: string, citations: { url: string; title?: string }[]): SearchHit[] {
  const hits: SearchHit[] = []
  for (const item of content.split(/\n\s*(?=\d{1,2}\.\s)/)) {
    const url = /https?:\/\/[^\s)\]—>]+/.exec(item)?.[0]?.replace(/[.,;]+$/, '')
    if (!url) continue
    const title = /\*\*(.+?)\*\*/.exec(item)?.[1]?.trim() ?? domainOf(url)
    const snippet = item
      .replace(/^\d{1,2}\.\s*/, '')
      .replace(/\*\*(.+?)\*\*/, '')
      .replace(url, '')
      .replace(/\*?(publication )?date (not (shown|available|known)|unknown)\.?\*?/gi, '')
      .replace(/\[\d+\]/g, '')
      .replace(/[*_`]/g, '')
      .replace(/^[\s—–:-]+/, '')
      .replace(/\s+/g, ' ')
      .trim()
    const published = /\b(20\d\d-\d\d-\d\d)\b/.exec(item)?.[1]
    hits.push({ title, url, snippet, published, engine: 'sonar' })
  }
  if (hits.length) return hits
  // free-form answer: give each citation the sentences that cite it ("… ₹99,900.[1][3]")
  const bySource = new Map<number, string[]>()
  for (const sentence of content.replace(/\*\*/g, '').split(/(?<=[.!?](?:\[\d+\])*)\s+|\n+/)) {
    for (const m of sentence.matchAll(/\[(\d+)\]/g)) {
      const k = Number(m[1]) - 1
      bySource.set(k, [...(bySource.get(k) ?? []), sentence.replace(/\[\d+\]/g, '').replace(/^[-*\d.\s]+/, '').trim()])
    }
  }
  return citations.map((c, i) => ({
    title: c.title?.replace(/^[\w.-]+ › .*?(?=[A-Z])/, '') || domainOf(c.url),
    url: c.url,
    snippet: oneLine((bySource.get(i) ?? []).join(' '), 600),
    engine: 'sonar' as const,
  }))
}

export async function sonarSearch(ctx: Pick<ToolContext, 'env' | 'signal' | 'chargeUsage'>, query: string, opts: SearchOptions): Promise<SearchHit[]> {
  const when = opts.recency === 'any' ? '' : ` Only include results published in the past ${opts.recency}.`
  const where = opts.site ? ` Only include results from ${opts.site}.` : ''
  const json = await openRouterChat(
    ctx,
    'web_search',
    {
      model: SONAR_MODEL,
      max_tokens: 900,
      temperature: 0,
      web_search_options: { search_context_size: 'low', ...(SONAR_COUNTRY[opts.region] ? { user_location: { country: SONAR_COUNTRY[opts.region] } } : {}) },
      messages: [
        {
          role: 'system',
          content: `List the top ${opts.count} web search results as numbered items: **title** — URL — publication date (YYYY-MM-DD) if known — then a 2-sentence factual excerpt with the key numbers. No commentary.${when}${where}`,
        },
        { role: 'user', content: opts.site ? `${query} site:${opts.site}` : query },
      ],
    },
    { timeoutMs: 40_000 },
  )
  const msg = json.choices?.[0]?.message
  const cites = (msg?.annotations ?? []).flatMap((a) => (a.url_citation?.url ? [{ url: a.url_citation.url, title: a.url_citation.title }] : []))
  return parseSonar(msg?.content ?? '', cites)
}

export function formatHits(query: string, hits: SearchHit[], opts: SearchOptions, searchedAs: string): { content: string; citations: Citation[] } {
  const filters = [opts.recency !== 'any' ? `recency: ${opts.recency}` : '', opts.site ? `site: ${opts.site}` : '', searchedAs !== query ? `searched as "${searchedAs}"` : '']
    .filter(Boolean)
    .join(', ')
  const names = { exa: 'Exa', duckduckgo: 'DuckDuckGo', sonar: 'Perplexity Sonar' }
  const engines = [...new Set(hits.map((h) => names[h.engine]))].join(' + ')
  const lines = hits.map((h, i) => {
    const meta = [domainOf(h.url), h.published ? h.published.slice(0, 10) : ''].filter(Boolean).join(' · ')
    return `[${i + 1}] ${h.title}\n${h.url}\n${meta}\n${h.snippet || '(no snippet)'}`
  })
  const content = clip(
    `Web results for "${query}"${filters ? ` (${filters})` : ''} — ${hits.length} via ${engines}:\n\n${lines.join('\n\n')}\n\n` +
      'Snippets are partial. For prices, specs, dates or anything you will state as fact, read the best 1–3 results with web_fetch first, and cite them.',
  )
  return { content, citations: hits.map((h) => ({ url: h.url, title: h.title, snippet: oneLine(h.snippet, 240) })) }
}

export const webSearch: Tool = {
  name: 'web_search',
  description:
    'Search the web for current or specific information: news, prices, product specs, people, companies, docs, ' +
    'events, anything after your training data or that you are not sure of. Returns titles, URLs, dates and text ' +
    'snippets with citations. Write a focused query the way a person would type it into Google (include the city or ' +
    '"India" for local things). Use `recency` for news and fast-moving topics, `site` to search one website. ' +
    'Follow up with web_fetch to read the best results in full.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The search query, e.g. "iPhone 17 price India Flipkart" or "RBI repo rate decision October 2026".' },
      count: { type: 'integer', minimum: 1, maximum: 10, description: 'How many results (default 5).' },
      recency: { type: 'string', enum: ['day', 'week', 'month', 'year', 'any'], description: 'Only results from this period (default any). Use day/week for news.' },
      site: { type: 'string', description: 'Restrict to one site/domain, e.g. "reddit.com" or "rbi.org.in".' },
      region: { type: 'string', description: 'Country code for regional ranking: "in" (default), "us", "uk", "global"…' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Searching the web for “${oneLine(str(args.query), 60)}”`,
  async run(args, ctx) {
    const query = str(args.query)
    if (!query) return { content: 'Error: `query` is required.', isError: true }
    const recency = (['day', 'week', 'month', 'year', 'any'].includes(str(args.recency)) ? str(args.recency) : 'any') as Recency
    const region = (str(args.region) || regionFromLocale(ctx)).toLowerCase()
    const opts: SearchOptions = { count: int(args.count, 5, 1, 10), recency, site: str(args.site) || undefined, region }
    const searchedAs = localizeQuery(query, region)
    const now = ctx.now().getTime()
    const keep = (h: SearchHit) => siteMatches(h.url, opts.site) && withinRecency(h.published, recency, now)

    const errors: string[] = []
    const hits: SearchHit[] = []
    const seen = new Set<string>()
    const engines: [string, () => Promise<SearchHit[]>][] = [
      ['Exa', () => exaSearch(ctx, searchedAs, opts)],
      ['DuckDuckGo', () => ddgSearch(searchedAs, opts, ctx.signal)],
      ['Sonar', () => sonarSearch(ctx, searchedAs, opts)],
    ]
    for (const [name, search] of engines) {
      if (hits.length >= Math.min(opts.count, 3)) break
      try {
        for (const h of (await search()).filter(keep)) {
          if (seen.has(normUrl(h.url))) continue
          seen.add(normUrl(h.url))
          hits.push(h)
        }
      } catch (e) {
        if (e instanceof BrainError && (e.code === 'budget_exceeded' || e.code === 'cancelled')) throw e
        errors.push(`${name}: ${(e as Error).message}`)
      }
    }
    hits.splice(opts.count)
    if (!hits.length) {
      return {
        content: errors.length
          ? `Web search failed (${errors.join('; ')}). Try again, rephrase, or answer from what you know and say it is unverified.`
          : `No results for "${query}"${opts.site ? ` on ${opts.site}` : ''}${recency !== 'any' ? ` in the past ${recency}` : ''}. Try a broader query or remove filters.`,
        isError: errors.length > 0,
      }
    }
    const { content, citations } = formatHits(query, hits, opts, searchedAs)
    return { content, citations, display: `${hits.length} results: ${hits.slice(0, 3).map((h) => domainOf(h.url)).join(', ')}` }
  },
}

function regionFromLocale(ctx: ToolContext): string {
  try {
    const loc = ctx.settings().locale ?? ''
    const cc = /[-_]([A-Za-z]{2})$/.exec(loc)?.[1]
    return cc ? cc.toLowerCase() : 'in'
  } catch {
    return 'in'
  }
}
