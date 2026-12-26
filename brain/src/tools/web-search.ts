/** Exa Search with publication, site and country filters, cited excerpts, and source diversity. */
import { BrainError, type Tool, type ToolContext } from '../contracts'
import type { Citation, SourceHit } from '../../../shared/protocol'
import { type ExaContext, publication, publicQuery, publicSource, requestExa, sourceLabel, UNTRUSTED } from './util/exa'
import { domainOf, int, str, TOOL_OUTPUT_LIMIT } from './util/text'

type Recency = 'day' | 'week' | 'month' | 'year' | 'any'
type SearchHit = SourceHit
const DAYS = { day: 1, week: 7, month: 31, year: 365 }

/** Adds "India" to shopping/local queries that don't name a place, so prices come back in ₹ from Indian stores. */
export function localizeQuery(query: string, region: string): string {
  if (region !== 'in') return query
  const local = /\b(price|prices|cost|buy|deal|deals|offer|sale|near me|store|shop|showroom|rs\.?|rupees?|launch date|availability|emi|on-road|salary|tax|gst|bank|visa|train|flight|weather)\b|₹/i
  const placed = /\b(india|indian|hyderabad|bangalore|bengaluru|mumbai|delhi|chennai|pune|kolkata|telangana|usa|us|uk|dubai|uae|europe|china|japan|global|worldwide)\b/i
  return local.test(query) && !placed.test(query) ? `${query} India` : query
}

/** A second result from the same outlet is less useful than one from a different publication. */
function diverseHits(hits: SearchHit[], count: number): SearchHit[] {
  const first: SearchHit[] = []
  const more: SearchHit[] = []
  const hosts = new Set<string>()
  for (const hit of hits) {
    const host = domainOf(hit.url)
    if (hosts.has(host)) more.push(hit)
    else first.push(hit)
    hosts.add(host)
  }
  return first.concat(more).slice(0, count)
}

function siteFilter(site: string): string | undefined {
  if (!site) return
  const raw = site.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')
  if (!/^[a-z0-9.-]+$/.test(raw) || raw.includes('..')) throw new BrainError('bad_request', 'Use a domain such as rbi.org.in for the site filter.', false, 400)
  return publicSource('https://' + raw).hostname
}

export const webSearch: Tool = {
  name: 'web_search',
  description:
    'Search public sources via Exa for current or specific information: news, prices, product specs, people, companies, docs, ' +
    'events, anything after your training data or that you are not sure of. Returns titles, URLs, dates and text ' +
    'snippets with citations. Use only public terms. Never send private notes, identifiers or credentials. Include the city or ' +
    '"India" for local things. Use `recency` for news and fast-moving topics, `site` to search one website. ' +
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
  available: (ctx) => Boolean(ctx.env.EXA_API_KEY?.trim()),
  title: () => 'Searching with Exa',
  async run(args, ctx) {
    if (!str(args.query)) return { content: 'Error: query is required.', isError: true }
    const hits = await sourceSearch(args, ctx)
    const count = hits.length
    if (!hits.length) return { content: 'Exa found no matching public sources. Try a broader query or remove filters. Explain any gaps.' }

    const header = UNTRUSTED + '\nThese are partial excerpts. Read primary sources with web_fetch before relying on details. Cite only retrieved URLs.\n'
    const lines: string[] = []
    const citations: Citation[] = []
    let remaining = TOOL_OUTPUT_LIMIT - header.length
    for (const h of hits) {
      const prefix = `\n[${citations.length + 1}] ${h.title} · ${h.published?.slice(0, 10) ?? 'date unknown'}\n${h.url}\n`
      const space = Math.min(Math.floor(remaining / (count - citations.length)), remaining) - prefix.length - 1
      if (prefix.length + 80 >= remaining) continue
      const excerpt = sourceLabel(h.snippet, Math.max(80, space))
      lines.push(prefix + excerpt + '\n')
      remaining -= prefix.length + excerpt.length + 1
      citations.push({ title: h.title, url: h.url, snippet: sourceLabel(excerpt, 240) })
    }
    return { content: header + lines.join(''), citations, display: `Exa · ${citations.length} sources · ${citations.slice(0, 3).map((c) => domainOf(c.url)).join(', ')}` }
  },
}

function regionFromLocale(ctx: Pick<ToolContext, 'settings'>): string {
  try {
    const loc = ctx.settings().locale ?? ''
    const cc = /[-_]([A-Za-z]{2})$/.exec(loc)?.[1]
    return cc ? cc.toLowerCase() : 'in'
  } catch {
    return 'in'
  }
}

export async function sourceSearch(
  args: Record<string, unknown>,
  ctx: ExaContext & Pick<ToolContext, 'settings' | 'now'>,
): Promise<SourceHit[]> {
  const query = publicQuery(str(args.query))
  if (!query.trim()) throw new BrainError('bad_request', 'Enter a search query.', false, 400)
  const recency = (['day', 'week', 'month', 'year', 'any'].includes(str(args.recency)) ? str(args.recency) : 'any') as Recency
  const region = (str(args.region) || regionFromLocale(ctx)).toLowerCase()
  const country = region === 'uk' ? 'GB' : /^[a-z]{2}$/.test(region) ? region.toUpperCase() : undefined
  const count = int(args.count, 5, 1, 10)
  const site = siteFilter(str(args.site))
  const now = ctx.now().getTime()
  const since = recency === 'any' ? undefined : now - DAYS[recency] * 86_400_000
  const { results } = await requestExa(ctx, 'search', {
    query: localizeQuery(query, region),
    type: 'auto',
    numResults: Math.min(10, count + 3),
    contents: { highlights: true },
    ...(country ? { userLocation: country } : {}),
    ...(site ? { includeDomains: [site] } : {}),
    ...(since !== undefined ? { startPublishedDate: new Date(since).toISOString(), endPublishedDate: new Date(now).toISOString() } : {}),
  })

  const hits: SearchHit[] = []
  const seen = new Set<string>()
  for (const page of results) {
    if (!page || typeof page.url !== 'string') continue
    let url: URL
    try { url = publicSource(page.url) } catch { continue }
    if (site && url.hostname !== site && !url.hostname.endsWith('.' + site)) continue
    const published = publication(page.publishedDate)
    if (since !== undefined && (!published || Date.parse(published) < since || Date.parse(published) > now)) continue
    const key = domainOf(url.href) + url.pathname.replace(/\/$/, '') + url.search
    if (seen.has(key)) continue
    seen.add(key)
    const highlights = Array.isArray(page.highlights) ? page.highlights.filter((h) => typeof h === 'string').join(' … ') : ''
    const snippet = sourceLabel(highlights || page.text, 900)
    hits.push({ url: url.href, title: sourceLabel(page.title) || url.hostname, snippet, published })
  }
  return diverseHits(hits, count)
}
