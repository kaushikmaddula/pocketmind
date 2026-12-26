/** Web pages and URL imports go to Exa Contents. File uploads use the separate attachment parser. */
import { BrainError, type ToolContext } from '../contracts'
import { publication, publicSource, requestExa, sourceLabel, type ExaContext } from './util/exa'
import { youTubeId } from './util/youtube'

type ReadCtx = ExaContext & Pick<ToolContext, 'db' | 'incognito' | 'projectId' | 'webSession'>
export interface ReadResult {
  url: string
  title: string
  kind: 'html' | 'pdf' | 'youtube'
  text: string
  published?: string
  byline?: string
  via: 'exa' | 'cache'
  notes: string[]
}

const MAX_TEXT = 200_000
const CACHE_TTL_MS = 30 * 60_000
const MAX_CACHED_CHARS = 1_000_000

export const READ_URL_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS tools_fetch_cache (
    key TEXT PRIMARY KEY,
    fetched_at INTEGER NOT NULL,
    result TEXT NOT NULL
  )`,
]

function cacheGet(db: ReadCtx['db'], key: string): ReadResult | undefined {
  try {
    const row = db.one<{ fetched_at: number; result: string }>('SELECT fetched_at, result FROM tools_fetch_cache WHERE key = ?', key)
    if (!row || Date.now() - row.fetched_at > CACHE_TTL_MS) return undefined
    return { ...(JSON.parse(row.result) as ReadResult), via: 'cache' }
  } catch {
    return undefined
  }
}

function cachePut(db: ReadCtx['db'], key: string, r: ReadResult): void {
  try {
    if (r.text.length > MAX_CACHED_CHARS) return
    db.run('INSERT OR REPLACE INTO tools_fetch_cache (key, fetched_at, result) VALUES (?, ?, ?)', key, Date.now(), JSON.stringify(r))
    db.run('DELETE FROM tools_fetch_cache WHERE fetched_at < ?', Date.now() - CACHE_TTL_MS)
  } catch {
    // cache is best effort
  }
}

// Parallel agents often select the same source. Keep one copy per turn even when a fresh crawl is requested.
const reads = new WeakMap<NonNullable<ToolContext['webSession']>, Map<string, Promise<ReadResult>>>()

export async function readUrl(ctx: ReadCtx, rawUrl: string, opts: { fresh?: boolean } = {}): Promise<ReadResult> {
  const url = publicSource(rawUrl)
  const session = ctx.webSession
  if (!session) return readPage(ctx, url, opts)
  const pages = reads.get(session) ?? new Map<string, Promise<ReadResult>>()
  reads.set(session, pages)
  const id = JSON.stringify([url.href, !!opts.fresh])
  const pending = pages.get(id)
  if (pending) return pending
  const page = readPage(ctx, url, opts)
  pages.set(id, page)
  return page
}

async function readPage(ctx: ReadCtx, url: URL, opts: { fresh?: boolean }): Promise<ReadResult> {
  // Never reuse pages from the legacy direct-fetch cache, other projects or temporary chats.
  const key = JSON.stringify(['exa-v1', ctx.projectId ?? null, url.href])
  if (!ctx.incognito && !opts.fresh) {
    const cached = cacheGet(ctx.db, key)
    if (cached) return cached
  }
  const response = await requestExa(ctx, 'contents', {
    urls: [url.href],
    text: { maxCharacters: MAX_TEXT },
    maxAgeHours: opts.fresh ? 0 : 1,
  })
  const status = response.statuses?.[0]
  const page = response.results[0]
  if ((status?.status && status.status !== 'success') || typeof page?.text !== 'string' || !page.text.trim()) {
    const code = status?.error?.httpStatusCode
    const reason = typeof code === 'number' ? ` (HTTP ${code})` : ''
    throw new BrainError('tool_error', `Exa could not read this page${reason}. Try another public source or attach the file.`, false, 502)
  }
  const resolved = publicSource(page.url || url.href)
  const kind = youTubeId(resolved.href) ? 'youtube' : /\.pdf$/i.test(resolved.pathname) ? 'pdf' : 'html'
  const notes = []
  if (page.text.length >= MAX_TEXT) notes.push('Exa extraction limit reached. The page may be incomplete.')
  if (kind === 'youtube') notes.push('Extracted page text. Do not assume a transcript is available.')
  if (kind === 'pdf') notes.push('For exact page numbers, attach the PDF.')
  if (!opts.fresh) notes.push('Exa may return a cached version. Request fresh=true for live details.')
  const read: ReadResult = {
    url: resolved.href,
    title: sourceLabel(page.title) || resolved.hostname,
    published: publication(page.publishedDate),
    byline: sourceLabel(page.author, 90) || undefined,
    text: page.text.slice(0, MAX_TEXT),
    via: 'exa',
    kind,
    notes,
  }
  if (!ctx.incognito) cachePut(ctx.db, key, read)
  return read
}
