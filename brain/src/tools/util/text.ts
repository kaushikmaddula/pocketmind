/**
 * Text helpers shared by the tools: trimming to the model's budget, chunking for the library, and cheap keyword
 * relevance so long pages can be cut down to the parts that answer the question.
 */

/** The model sees at most ~8k chars per tool result (contracts.ts ToolResult.content). */
export const TOOL_OUTPUT_LIMIT = 8000

/** Cuts text to `max` chars on a line/word boundary and says how much was dropped. */
export function clip(text: string, max = TOOL_OUTPUT_LIMIT): string {
  if (text.length <= max) return text
  const room = Math.max(0, max - 60)
  let cut = text.lastIndexOf('\n', room)
  if (cut < room * 0.8) cut = text.lastIndexOf(' ', room)
  if (cut < room * 0.8) cut = room
  return `${text.slice(0, cut).trimEnd()}\n…[truncated ${text.length - cut} chars]`
}

/** One line, no runs of whitespace, at most `max` chars. */
export function oneLine(text: string, max = 300): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`
}

const STOPWORDS = new Set(
  (
    'a an the and or but if then so of to in on at by for with from into over under about as is are was were be been ' +
    'being do does did doing have has had having i me my we our you your he she it its they them their this that these ' +
    'those what which who whom whose when where why how all any both each few more most other some such no nor not only ' +
    'own same than too very can will just should now please tell show give find get me also vs versus'
  ).split(' '),
)

/** Lower-case word tokens without stopwords (keeps numbers and non-Latin scripts). */
export function tokenize(text: string): string[] {
  const out: string[] = []
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (raw.length < 2 && !/\d/.test(raw)) continue
    if (STOPWORDS.has(raw)) continue
    out.push(raw)
  }
  return out
}

/**
 * BM25-flavoured score of `text` for the query terms: rewards rare terms, saturates repeats, and adds a bonus when
 * the exact phrase appears. Good enough to pick the right passages of one document without an index.
 */
export function keywordScore(queryTerms: string[], text: string, idf?: Map<string, number>): number {
  if (!queryTerms.length) return 0
  const tokens = tokenize(text)
  if (!tokens.length) return 0
  const tf = new Map<string, number>()
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1)
  const k1 = 1.2
  const b = 0.75
  const avg = 180
  let score = 0
  for (const term of new Set(queryTerms)) {
    const f = tf.get(term) ?? prefixMatches(term, tf)
    if (!f) continue
    const w = idf?.get(term) ?? 1
    score += (w * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * tokens.length) / avg))
  }
  return score
}

/** counts tokens that share a stem-ish prefix ("price" ~ "prices", "pricing") */
function prefixMatches(term: string, tf: Map<string, number>): number {
  if (term.length < 4) return 0
  const stem = term.slice(0, Math.max(4, term.length - 3))
  let n = 0
  for (const [tok, c] of tf) if (tok.startsWith(stem)) n += c * 0.7
  return n
}

/** Inverse document frequency of each query term across `docs`. */
export function idfFor(queryTerms: string[], docs: string[]): Map<string, number> {
  const sets = docs.map((d) => new Set(tokenize(d)))
  const idf = new Map<string, number>()
  for (const term of new Set(queryTerms)) {
    const n = sets.filter((s) => s.has(term)).length
    idf.set(term, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)))
  }
  return idf
}

export interface Chunk {
  text: string
  index: number
  /** 1-based PDF page the chunk starts on */
  page?: number
  /** seconds into a video */
  startSec?: number
}

/**
 * Splits text into non-overlapping chunks of about `size` chars on paragraph, then sentence, boundaries. Headings
 * stick to the paragraph after them so a chunk never ends with a dangling title. Non-overlapping on purpose: the
 * library rebuilds the full document from its chunks.
 */
export function chunkText(text: string, size = 1200): string[] {
  const paras = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
  const pieces: string[] = []
  for (const p of paras) {
    if (p.length <= size) pieces.push(p)
    else pieces.push(...splitLong(p, size))
  }
  const chunks: string[] = []
  let cur = ''
  let lastWasHeading = false
  for (const piece of pieces) {
    if (cur && cur.length + piece.length + 2 > size && !lastWasHeading) {
      chunks.push(cur)
      cur = piece
    } else {
      cur = cur ? `${cur}\n\n${piece}` : piece
    }
    lastWasHeading = /^#{1,6}\s/.test(piece) && !piece.includes('\n')
  }
  if (cur) chunks.push(cur)
  return chunks
}

function splitLong(p: string, size: number): string[] {
  const sentences = p.match(/[^.!?。\n]+(?:[.!?。]+["')\]]*\s*|\n|$)/g) ?? [p]
  const out: string[] = []
  let cur = ''
  for (const s of sentences) {
    if (s.length > size) {
      if (cur) out.push(cur.trim())
      cur = ''
      for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size).trim())
      continue
    }
    if (cur.length + s.length > size) {
      out.push(cur.trim())
      cur = s
    } else cur += s
  }
  if (cur.trim()) out.push(cur.trim())
  return out.filter(Boolean)
}

/** Chunks a paged document (PDF), remembering the page each chunk came from. */
export function chunkPages(pages: string[], size = 1200): Chunk[] {
  const out: Chunk[] = []
  pages.forEach((pageText, i) => {
    for (const text of chunkText(pageText, size)) out.push({ text, index: out.length, page: i + 1 })
  })
  return out
}

/**
 * Picks the passages of a long document that best answer `question`, keeps them in document order, always keeps the
 * opening (it usually says what the page is), and fits them in `budget` chars. Returns '' gaps as "…".
 */
export function selectRelevant(text: string, question: string, budget: number, scores?: number[]): string {
  if (text.length <= budget) return text
  const chunks = chunkText(text, 900)
  const terms = tokenize(question)
  const idf = idfFor(terms, chunks)
  const ranked = chunks
    .map((c, i) => ({ i, score: scores?.[i] ?? keywordScore(terms, c, idf) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
  const keep = new Set<number>([0])
  let used = chunks[0]?.length ?? 0
  for (const r of ranked) {
    if (keep.has(r.i)) continue
    const len = chunks[r.i]?.length ?? 0
    if (used + len + 8 > budget) continue
    keep.add(r.i)
    used += len + 8
  }
  const ordered = [...keep].sort((a, b) => a - b)
  let out = ''
  let prev = -1
  for (const i of ordered) {
    if (prev >= 0 && i !== prev + 1) out += '\n\n…\n\n'
    else if (prev >= 0) out += '\n\n'
    out += chunks[i]
    prev = i
  }
  return out
}

/** Cosine similarity of two equal-length vectors. */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a[i] as number
    const y = b[i] as number
    dot += x * y
    na += x * x
    nb += y * y
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** Float32Array ↔ SQLite BLOB */
export function vecToBlob(v: Float32Array): ArrayBuffer {
  return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer
}
export function blobToVec(b: ArrayBuffer | Uint8Array): Float32Array {
  const u8 = b instanceof Uint8Array ? b : new Uint8Array(b)
  const copy = new Uint8Array(u8.byteLength)
  copy.set(u8)
  return new Float32Array(copy.buffer)
}

/** "00:03:15" / "03:15" from seconds */
export function timestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Hostname without "www." for compact source labels. */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Reads a string arg, trimmed; '' when missing. */
export function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
}

/** Reads an integer arg clamped to [min, max]. */
export function int(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.round(n)))
}

/** base64 of bytes without stack blow-ups on big buffers */
export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Parses a data URL into mime + bytes. */
export function parseDataUrl(url: string): { mime: string; bytes: Uint8Array } | undefined {
  const m = /^data:([^;,]+)?((?:;[^;,]+)*?)(;base64)?,(.*)$/s.exec(url)
  if (!m) return undefined
  const mime = m[1] || 'application/octet-stream'
  const data = m[4] ?? ''
  const bytes = m[3] ? fromBase64(data) : new TextEncoder().encode(decodeURIComponent(data))
  return { mime, bytes }
}
