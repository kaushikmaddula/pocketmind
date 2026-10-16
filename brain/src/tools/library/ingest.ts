/**
 * Background ingestion: source → text → chunks → embeddings → summary → ready. Runs from the POST route via
 * waitUntil; a watchdog timer retries once if the Durable Object was evicted mid-way, then marks the item as error.
 */
import type { LibraryCreate, LibraryItem } from '../../../../shared/protocol'
import type { RunContext } from '../../contracts'
import { getAttachment } from '../../core/api'
import { readUrl } from '../read-url'
import { attachmentBytes } from '../util/attachments'
import { extractBytes } from '../util/extract'
import { chunkPages, chunkText, timestamp, type Chunk } from '../util/text'
import { getItemRow, markError, storeChunks, type NewChunk } from './store'

export type IngestCtx = Pick<RunContext, 'env' | 'db' | 'files' | 'models' | 'settings' | 'signal' | 'now'>

/** ~2.4M chars; a 600-page book. Beyond that the rest is dropped with a note in the summary. */
const MAX_CHUNKS = 2000
const CHUNK_SIZE = 1200
const EMBED_BATCH = 64

interface Extraction {
  title: string
  kind?: LibraryItem['kind']
  chunks: Chunk[]
  size: number
}

export async function extractForLibrary(ctx: IngestCtx, item: { id: string; title: string; kind: LibraryItem['kind'] }, req: LibraryCreate): Promise<Extraction> {
  if (req.kind === 'note' || req.kind === 'text') {
    return { title: req.title || item.title, chunks: chunkText(req.text, CHUNK_SIZE).map((text, index) => ({ text, index })), size: new TextEncoder().encode(req.text).byteLength }
  }
  if (req.kind === 'url' || req.kind === 'youtube') {
    const read = await readUrl(ctx, req.url, { noCache: true })
    if (read.kind === 'youtube' && read.segments?.length) {
      return { title: read.title, kind: 'youtube', chunks: chunkSegments(read.segments), size: read.text.length }
    }
    if (read.kind === 'pdf' && read.pages) {
      return { title: read.title, kind: 'pdf', chunks: chunkPages(read.pages, CHUNK_SIZE), size: read.text.length }
    }
    return { title: read.title, kind: read.kind === 'youtube' ? 'youtube' : 'url', chunks: chunkText(read.text, CHUNK_SIZE).map((text, index) => ({ text, index })), size: read.text.length }
  }
  if (req.kind !== 'file') throw new Error(`Unknown library kind`)
  const att = getAttachment(ctx.db, req.attachmentId)
  if (!att) throw new Error(`Attachment ${req.attachmentId} not found`)
  const bytes = await attachmentBytes(ctx as RunContext, att)
  const ex = await extractBytes(ctx, bytes, { mime: att.mime, name: att.name, feature: 'library' })
  const kind: LibraryItem['kind'] = ex.kind === 'pdf' ? 'pdf' : ex.kind === 'image' ? 'image' : ex.kind === 'text' ? 'text' : 'file'
  const chunks = ex.pages ? chunkPages(ex.pages, CHUNK_SIZE) : chunkText(ex.text, CHUNK_SIZE).map((text, index) => ({ text, index }))
  return { title: ex.title && ex.title.length > 3 ? ex.title : att.name, kind, chunks, size: bytes.byteLength }
}

/** Transcript blocks → ~CHUNK_SIZE chunks that remember where in the video they start. */
export function chunkSegments(segments: { startSec: number; text: string }[]): Chunk[] {
  const out: Chunk[] = []
  let cur: Chunk | undefined
  for (const s of segments) {
    const line = `[${timestamp(s.startSec)}] ${s.text}`
    if (!cur || cur.text.length + line.length > CHUNK_SIZE) {
      cur = { text: line, index: out.length, startSec: s.startSec }
      out.push(cur)
    } else cur.text += `\n${line}`
  }
  return out
}

export async function summarize(ctx: IngestCtx, title: string, chunks: Chunk[]): Promise<{ summary?: string; title?: string }> {
  if (!chunks.length) return {}
  // opening + evenly spaced samples, so long documents are summarised as a whole, not just their first pages
  const picks = new Set<number>([0, 1, 2])
  const step = Math.max(1, Math.floor(chunks.length / 8))
  for (let i = 3; i < chunks.length && picks.size < 11; i += step) picks.add(i)
  const sample = [...picks]
    .filter((i) => i < chunks.length)
    .map((i) => chunks[i]?.text ?? '')
    .join('\n\n…\n\n')
    .slice(0, 14_000)
  let model = 'google/gemini-2.5-flash-lite'
  try {
    model = ctx.settings().helperModel || model
  } catch {
    // default
  }
  const wantTitle = needsTitle(title)
  try {
    const res = await ctx.models.complete({
      model,
      feature: 'library',
      maxTokens: 400,
      temperature: 0.2,
      signal: ctx.signal,
      messages: [
        { role: 'system', content: 'You write short factual summaries of documents for a personal knowledge library. Plain text, no preamble.' },
        {
          role: 'user',
          content:
            `Title: ${title}\n\nContent (excerpts):\n${sample}\n\n` +
            (wantTitle ? 'First line: "Title: " and a short descriptive title (max 10 words). Then a blank line, then the summary.\n' : '') +
            'Summarise in 2–4 sentences: what this is and its key points, including notable names, numbers and dates.',
        },
      ],
    })
    const text = res.text.trim()
    if (!text) return {}
    const m = wantTitle ? /^\s*\**Title:?\**\s*(.+)\n+/i.exec(text) : null
    return m ? { title: m[1]?.replace(/["*]/g, '').trim().slice(0, 120), summary: text.slice(m[0].length).trim() || undefined } : { summary: text }
  } catch {
    return {}
  }
}

/** File names and ids ("1706.03762", "IMG_2041.pdf") make poor titles; the summariser proposes one instead. */
export function needsTitle(title: string): boolean {
  const t = title.trim()
  return t.length < 4 || !/\s/.test(t) || /^(scan|img|document|file|untitled)[\s_-]*\d*/i.test(t)
}

export async function embedChunks(ctx: IngestCtx, title: string, chunks: Chunk[]): Promise<(Float32Array | undefined)[]> {
  const out: (Float32Array | undefined)[] = []
  for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
    const batch = chunks.slice(i, i + EMBED_BATCH).map((c) => `${title}\n\n${c.text}`.slice(0, 4000))
    const vecs = await ctx.models.embed(batch)
    for (let j = 0; j < batch.length; j++) out.push(vecs[j])
  }
  return out
}

/** Runs the whole pipeline for one item. Never throws: failures land on the item as status=error. */
export async function ingestItem(ctx: IngestCtx, itemId: string): Promise<void> {
  const row = getItemRow(ctx.db, itemId)
  if (!row || !row.request) return
  ctx.db.run('UPDATE tools_library_items SET attempts = attempts + 1, updated_at = ? WHERE id = ?', ctx.now().getTime(), itemId)
  try {
    const req = JSON.parse(row.request) as LibraryCreate
    const ex = await extractForLibrary(ctx, { id: row.id, title: row.title, kind: row.kind }, req)
    if (!ex.chunks.length || !ex.chunks.some((c) => c.text.trim())) throw new Error('No readable text found')
    const dropped = Math.max(0, ex.chunks.length - MAX_CHUNKS)
    const chunks = ex.chunks.slice(0, MAX_CHUNKS)
    const [vecs, { summary, title }] = await Promise.all([embedChunks(ctx, ex.title, chunks), summarize(ctx, ex.title, chunks)])
    if (!getItemRow(ctx.db, itemId)) return // deleted while we worked
    const stored: NewChunk[] = chunks.map((c, i) => ({ text: c.text, page: c.page, startSec: c.startSec, embedding: vecs[i] }))
    storeChunks(ctx.db, itemId, stored, {
      title: title || ex.title,
      summary: dropped ? `${summary ?? ''} (Only the first ${MAX_CHUNKS} sections were saved; the document is very long.)`.trim() : summary,
      size: ex.size,
      kind: ex.kind,
      now: ctx.now().getTime(),
    })
  } catch (e) {
    if (getItemRow(ctx.db, itemId)) markError(ctx.db, itemId, (e as Error).message || 'Ingestion failed', ctx.now().getTime())
  }
}
