/**
 * readUrl: any URL → text. Shared by web_fetch (which trims to the question) and the library (which keeps it all).
 * Routing: YouTube → transcript · PDF → unpdf · HTML → readability Markdown (Browser Rendering when the page needs
 * JavaScript or blocks plain fetches) · JSON/text → as is · images → vision description · Office → unzip.
 */
import { BrainError, type ToolContext } from '../contracts'
import { renderPage } from './util/browser'
import { describeImage, extractBytes } from './util/extract'
import { htmlToMarkdown, needsBrowser } from './util/html'
import { decodeText, safeFetch } from './util/net'
import { officeKind } from './util/office'
import { extractPdf, isPdf } from './util/pdf'
import { toBase64 } from './util/text'
import { fetchTranscript, formatTranscript, youTubeId, type TranscriptLine } from './util/youtube'

export type ReadCtx = Pick<ToolContext, 'env' | 'db' | 'models' | 'settings' | 'signal'>

export interface ReadResult {
  url: string
  title: string
  kind: 'html' | 'pdf' | 'youtube' | 'json' | 'text' | 'image' | 'office'
  text: string
  /** PDFs: text per page */
  pages?: string[]
  /** YouTube: timestamped ~30 s blocks */
  segments?: TranscriptLine[]
  published?: string
  byline?: string
  /** "browser" when Browser Rendering produced the text */
  via: 'direct' | 'browser' | 'transcript' | 'cache'
  notes: string[]
}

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

export async function readUrl(ctx: ReadCtx, rawUrl: string, opts: { render?: boolean; noCache?: boolean; question?: string } = {}): Promise<ReadResult> {
  const key = `${rawUrl}${opts.render ? '#render' : ''}`
  if (!opts.noCache) {
    const hit = cacheGet(ctx.db, key)
    if (hit) return hit
  }
  const result = await readUrlUncached(ctx, rawUrl, opts)
  cachePut(ctx.db, key, result)
  return result
}

async function readUrlUncached(ctx: ReadCtx, rawUrl: string, opts: { render?: boolean; question?: string }): Promise<ReadResult> {
  const yt = youTubeId(rawUrl)
  if (yt && /youtu/.test(rawUrl)) return readYouTube(ctx, yt)

  const notes: string[] = []
  const browserOk = Boolean(ctx.env.BROWSER)
  if (opts.render && browserOk) return readWithBrowser(ctx, rawUrl, notes)

  let res: Awaited<ReturnType<typeof safeFetch>>
  try {
    res = await safeFetch(rawUrl, { signal: ctx.signal, maxBytes: 25 * 1024 * 1024, timeoutMs: 20_000 })
  } catch (e) {
    if (e instanceof BrainError && (e.code === 'bad_request' || e.code === 'cancelled')) throw e
    if (browserOk) {
      notes.push(`Direct fetch failed (${(e as Error).message}); used a headless browser.`)
      return readWithBrowser(ctx, rawUrl, notes)
    }
    throw e
  }
  if (res.truncated) notes.push('The file was larger than 25 MB; only the first 25 MB were read.')
  const ct = res.contentType

  if (isPdf(res.bytes, ct)) {
    const pdf = await extractPdf(res.bytes)
    const title = pdf.title || decodeURIComponent(new URL(res.url).pathname.split('/').pop() || 'PDF')
    if (!pdf.pages.join('').trim()) notes.push('This PDF has no text layer (scanned). Add it to the library or attach it to OCR it.')
    return { url: res.url, title, kind: 'pdf', text: pdf.pages.join('\n\n'), pages: pdf.pages, via: 'direct', notes: [...notes, `${pdf.totalPages} pages`] }
  }

  if (ct.startsWith('image/')) {
    if (res.bytes.byteLength > 10 * 1024 * 1024) throw new BrainError('tool_error', 'Image is larger than 10 MB', false, 413)
    const text = await describeImage(ctx, `data:${ct.split(';')[0]};base64,${toBase64(res.bytes)}`, opts.question, 'web_fetch')
    return { url: res.url, title: new URL(res.url).pathname.split('/').pop() || 'Image', kind: 'image', text, via: 'direct', notes: ['Described by a vision model.'] }
  }

  const name = decodeURIComponent(new URL(res.url).pathname.split('/').pop() || '')
  if (officeKind(name, ct)) {
    const ex = await extractBytes(ctx, res.bytes, { mime: ct, name, feature: 'web_fetch' })
    return { url: res.url, title: name, kind: 'office', text: ex.text, via: 'direct', notes }
  }

  if (ct.includes('json')) {
    const raw = decodeText(res.bytes, ct)
    let text = raw
    try {
      text = JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
      // not valid JSON; return as text
    }
    return { url: res.url, title: name || new URL(res.url).hostname, kind: 'json', text, via: 'direct', notes: statusNote(res.status, notes) }
  }

  const isHtml = ct.includes('html') || ct.includes('xml+xhtml') || (!ct && /^\s*<(!doctype|html)/i.test(decodeText(res.bytes.subarray(0, 512))))
  if (!isHtml) {
    if (ct.startsWith('text/') || ct.includes('xml') || ct.includes('javascript') || !ct) {
      return { url: res.url, title: name || new URL(res.url).hostname, kind: 'text', text: decodeText(res.bytes, ct), via: 'direct', notes: statusNote(res.status, notes) }
    }
    throw new BrainError('tool_error', `Unsupported content type ${ct} at ${res.url}`, false, 415)
  }

  const html = decodeText(res.bytes, ct)
  const page = htmlToMarkdown(html, res.url)
  const blocked = res.status === 403 || res.status === 429 || res.status === 503 || res.status === 401
  if (browserOk && opts.render !== false && (blocked || needsBrowser(html, page))) {
    try {
      return await readWithBrowser(ctx, res.url, [...notes, blocked ? `The site answered ${res.status} to a plain fetch; used a headless browser.` : 'The page needs JavaScript; used a headless browser.'])
    } catch (e) {
      notes.push(`Headless browser failed too (${(e as Error).message}).`)
    }
  }
  if (res.status >= 400 && page.markdown.length < 500) {
    throw new BrainError('tool_error', `${new URL(res.url).hostname} answered HTTP ${res.status}${page.title ? ` (${page.title})` : ''}`, res.status >= 500, 502)
  }
  return {
    url: res.url,
    title: page.title || new URL(res.url).hostname,
    kind: 'html',
    text: page.markdown,
    published: page.published,
    byline: page.byline,
    via: 'direct',
    notes: statusNote(res.status, notes),
  }
}

function statusNote(status: number, notes: string[]): string[] {
  return status >= 400 ? [...notes, `HTTP ${status}`] : notes
}

async function readWithBrowser(ctx: ReadCtx, url: string, notes: string[]): Promise<ReadResult> {
  if (!ctx.env.BROWSER) throw new BrainError('tool_error', 'Browser Rendering is not configured', false, 501)
  const rendered = await renderPage(ctx.env.BROWSER, url, { signal: ctx.signal })
  const page = htmlToMarkdown(rendered.html, rendered.url)
  return {
    url: rendered.url,
    title: page.title || rendered.title || new URL(rendered.url).hostname,
    kind: 'html',
    text: page.markdown,
    published: page.published,
    byline: page.byline,
    via: 'browser',
    notes,
  }
}

/**
 * Video-model fallback. Flash-Lite ($0.10/M input, 1M context) bounds the worst case at ~$0.10 even when YouTube
 * hides the length; Flash (3× the price; a 14-min talk cost $0.09 and took 90 s live) is only a fallback for
 * videos known to be ≤ 20 min.
 */
export const VIDEO_MODEL_MAX_SEC = 60 * 60
export const VIDEO_MODEL = 'google/gemini-2.5-flash-lite'

async function transcribeWithVideoModel(ctx: ReadCtx, url: string, lengthSec?: number): Promise<string> {
  const res = await ctx.models.complete({
    model: VIDEO_MODEL,
    fallbacks: lengthSec && lengthSec <= 20 * 60 ? ['google/gemini-2.5-flash'] : [],
    feature: 'web_fetch',
    maxTokens: 12_000,
    temperature: 0,
    reasoning: { maxTokens: 0 },
    signal: ctx.signal,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Transcribe the speech in this video. Group it into paragraphs of about 30 seconds, each starting with its timestamp as [m:ss]. No commentary.' },
          // OpenRouter's video input part (not in the shared ContentPart union yet)
          { type: 'video_url', video_url: { url } } as never,
        ],
      },
    ],
  })
  return res.text.trim()
}

/** "[3:15] text" paragraphs → transcript blocks */
export function parseTimestamped(text: string): TranscriptLine[] {
  const out: TranscriptLine[] = []
  for (const m of text.matchAll(/\[(?:(\d+):)?(\d{1,2}):(\d{2})\]\s*([^[]+)/g)) {
    out.push({ startSec: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: (m[4] ?? '').trim() })
  }
  return out
}

async function readYouTube(ctx: ReadCtx, id: string): Promise<ReadResult> {
  const t = await fetchTranscript(id, { signal: ctx.signal })
  const url = `https://www.youtube.com/watch?v=${id}`
  const head = [t.author ? `Channel: ${t.author}` : '', t.lengthSec ? `Length: ${Math.round(t.lengthSec / 60)} min` : ''].filter(Boolean).join(' · ')
  if (!t.lines.length && (t.lengthSec ?? 0) <= VIDEO_MODEL_MAX_SEC) {
    // YouTube often refuses caption downloads from Cloudflare IPs; Gemini can watch the video itself (~$0.007/min)
    try {
      const text = await transcribeWithVideoModel(ctx, url, t.lengthSec)
      if (text) {
        return {
          url,
          title: t.title,
          kind: 'youtube',
          text: `${head}\n\nTranscript (by a video model — may paraphrase):\n\n${text}`.trim(),
          segments: parseTimestamped(text),
          via: 'transcript',
          notes: [`Captions unavailable (${t.unavailable ?? 'blocked'}); transcribed by ${VIDEO_MODEL}`],
        }
      }
    } catch {
      // fall through to description-only
    }
  }
  if (!t.lines.length) {
    const desc = t.description?.trim() ? `\n\nVideo description:\n${t.description.trim()}` : ''
    return {
      url,
      title: t.title,
      kind: 'youtube',
      text: `${head}\n\nNo transcript is available for this video (${t.unavailable ?? 'no captions'}).${desc}`.trim(),
      via: 'transcript',
      notes: ['No captions'],
    }
  }
  const { text, blocks } = formatTranscript(t.lines)
  const notes = [`Transcript (${t.language ?? '?'}${t.auto ? ', auto-generated' : ''})`]
  const desc = t.description?.trim() ? `Description: ${t.description.trim().slice(0, 600)}\n\n` : ''
  return { url, title: t.title, kind: 'youtube', text: `${head}\n\n${desc}Transcript:\n\n${text}`.trim(), segments: blocks, via: 'transcript', notes }
}
