import type { Citation } from '@/lib/types'
import { isObj, str } from './util'

const TRACKING_PARAM = /^(utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid)$/i

function parseHttpUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined
  } catch {
    return undefined
  }
}

/** http(s) URL with tracking params (e.g. OpenAI's `utm_source=openai`) removed; undefined for anything else. */
export function cleanCitationUrl(raw: string): string | undefined {
  const url = parseHttpUrl(raw)
  if (!url) return undefined
  const tracking = [...url.searchParams.keys()].filter((k) => TRACKING_PARAM.test(k))
  for (const key of tracking) url.searchParams.delete(key)
  return url.href
}

/** Dedupe key: ignores scheme, `www.`, fragment, trailing slash, tracking params and query order. */
export function citationKey(raw: string): string | undefined {
  const url = parseHttpUrl(raw)
  if (!url) return undefined
  const host = url.hostname.replace(/^www\./, '') + (url.port ? `:${url.port}` : '')
  const path = url.pathname.replace(/\/+$/, '')
  const params = [...url.searchParams].filter(([k]) => !TRACKING_PARAM.test(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const query = new URLSearchParams(params).toString()
  return `${host}${path}${query ? `?${query}` : ''}`
}

/** Drops placeholder titles: empty, bare citation numbers ("1", "[2]") or the URL itself. */
export function cleanCitationTitle(raw: unknown, url: string): string | undefined {
  const title = str(raw)?.replace(/\s+/g, ' ').trim()
  if (!title || /^\[?\d+\]?$/.test(title) || title === url) return undefined
  return title
}

/** `url_citation` annotations, flat (OpenAI/xAI Responses) or nested under `url_citation` (chat completions). */
export function annotationCitation(annotation: unknown): { url: string; title?: string } | undefined {
  if (!isObj(annotation) || annotation.type !== 'url_citation') return undefined
  const body = isObj(annotation.url_citation) ? annotation.url_citation : annotation
  const url = str(body.url)
  if (!url) return undefined
  const title = str(body.title)
  return title ? { url, title } : { url }
}

/** Ordered, de-duplicated sources. `add*` return true when the list changed. */
export class CitationList {
  private readonly items: Citation[] = []
  private readonly byKey = new Map<string, number>()

  get size(): number {
    return this.items.length
  }

  /** a copy, safe to hand to callbacks */
  get list(): Citation[] {
    return this.items.map((c) => ({ ...c }))
  }

  add(rawUrl: unknown, rawTitle?: unknown): boolean {
    const raw = str(rawUrl)
    const url = raw && cleanCitationUrl(raw)
    const key = url && citationKey(url)
    if (!url || !key) return false
    const title = cleanCitationTitle(rawTitle, url)
    const existing = this.byKey.get(key)
    if (existing !== undefined) {
      const item = this.items[existing]!
      if (item.title || !title) return false
      item.title = title
      return true
    }
    this.byKey.set(key, this.items.length)
    this.items.push(title ? { url, title } : { url })
    return true
  }

  addAnnotation(annotation: unknown): boolean {
    const c = annotationCitation(annotation)
    return c ? this.add(c.url, c.title) : false
  }

  addAnnotations(list: unknown): boolean {
    if (!Array.isArray(list)) return false
    let changed = false
    for (const a of list) changed = this.addAnnotation(a) || changed
    return changed
  }

  /** Plain source lists: strings or `{ url, title }` objects (xAI / Perplexity `citations`). */
  addSources(list: unknown): boolean {
    if (!Array.isArray(list)) return false
    let changed = false
    for (const s of list) {
      if (typeof s === 'string') changed = this.add(s) || changed
      else if (isObj(s)) changed = this.add(s.url, s.title) || changed
    }
    return changed
  }
}

export function dedupeCitations(citations: Citation[]): Citation[] {
  const list = new CitationList()
  for (const c of citations) list.add(c.url, c.title)
  return list.list
}
