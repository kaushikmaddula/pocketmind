/** Attachments: owner uploads and generated images, stored through Files; turned into model content parts. */
import type { Attachment, Id } from '../../../shared/protocol'
import { BrainError, type ContentPart, type Db, type Files } from '../contracts'
import { extractReadablePdf, pagesToText } from '../tools/util/pdf'
import { badRequest, bytesToBase64, truncate } from './util'

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** Text files are inlined up to this many characters. */
const MAX_TEXT_CHARS = 120_000

const TEXT_MIME = /^(text\/|application\/(json|xml|javascript|typescript|x-yaml|yaml|x-sh|sql|csv|x-ndjson|ld\+json))/i
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sh|sql|env\.example)$/i

export function kindFor(mime: string): Attachment['kind'] {
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('audio/')) return 'audio'
  return 'file'
}

export function isTextLike(mime: string, name: string): boolean {
  return TEXT_MIME.test(mime) || TEXT_EXT.test(name)
}

interface AttachmentRow {
  id: string
  kind: string
  name: string
  mime: string
  size: number
  width: number | null
  height: number | null
}

function rowToAttachment(r: AttachmentRow): Attachment {
  const a: Attachment = { id: r.id, kind: r.kind as Attachment['kind'], name: r.name, mime: r.mime, size: r.size, url: `/v1/attachments/${r.id}` }
  if (r.width) a.width = r.width
  if (r.height) a.height = r.height
  return a
}

export function getAttachment(db: Db, id: Id): Attachment | undefined {
  const r = db.one<AttachmentRow>('SELECT * FROM attachments WHERE id = ?', id)
  return r ? rowToAttachment(r) : undefined
}

/** PNG/JPEG/GIF/WebP pixel size from the header bytes (no decoding). */
export function imageSize(b: Uint8Array): { width: number; height: number } | undefined {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { width: dv.getUint32(16), height: dv.getUint32(20) }
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49) return { width: dv.getUint16(6, true), height: dv.getUint16(8, true) }
  if (b.length > 30 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const fourcc = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!)
    if (fourcc === 'VP8X') return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) }
    if (fourcc === 'VP8 ') return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff }
    if (fourcc === 'VP8L') {
      const bits = dv.getUint32(21, true)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined
      const marker = b[i + 1]!
      const len = dv.getUint16(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) }
      }
      i += 2 + len
    }
  }
  return undefined
}

export async function saveAttachment(db: Db, files: Files, bytes: Uint8Array, mime: string, name: string): Promise<Attachment> {
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new BrainError('bad_request', `Attachments are limited to ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`, false, 413)
  }
  const cleanMime = (mime || 'application/octet-stream').split(';')[0]!.trim().toLowerCase()
  const cleanName = (name || 'file').replace(/[\\/\0]/g, '_').slice(0, 200)
  const { id, size } = await files.put(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
    mime: cleanMime,
    name: cleanName,
  })
  const kind = kindFor(cleanMime)
  const dims = kind === 'image' ? imageSize(bytes) : undefined
  db.run(
    'INSERT INTO attachments (id, kind, name, mime, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    kind,
    cleanName,
    cleanMime,
    size,
    dims?.width ?? null,
    dims?.height ?? null,
    Date.now(),
  )
  return getAttachment(db, id)!
}

/** POST /v1/attachments: raw body with Content-Type and X-Filename (URI-encoded). */
export async function uploadFromRequest(db: Db, files: Files, req: Request): Promise<Attachment> {
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > MAX_ATTACHMENT_BYTES) throw new BrainError('bad_request', 'Attachments are limited to 20 MB', false, 413)
  const buf = new Uint8Array(await req.arrayBuffer())
  if (!buf.byteLength) throw badRequest('Empty upload')
  let name = req.headers.get('x-filename') ?? 'file'
  try {
    name = decodeURIComponent(name)
  } catch {
    // keep the raw header
  }
  return saveAttachment(db, files, buf, req.headers.get('content-type') ?? 'application/octet-stream', name)
}

export async function attachmentResponse(db: Db, files: Files, id: Id): Promise<Response | undefined> {
  const att = getAttachment(db, id)
  if (!att) return undefined
  const file = await files.get(id)
  if (!file) return undefined
  return new Response(file.body, {
    headers: {
      'Content-Type': att.mime,
      'Content-Length': String(file.size),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(att.name)}`,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      // An uploaded HTML/SVG file must never run script on the Brain's origin.
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    },
  })
}

/** image → data URL, PDF → locally extracted text, text files → text part; anything else → a short note. */
export async function attachmentToContentWith(files: Files, att: Attachment): Promise<ContentPart> {
  const bytes = await files.getBytes(att.id)
  if (!bytes) return { type: 'text', text: `[Attachment ${att.name} is no longer available]` }
  const u8 = new Uint8Array(bytes)
  if (att.kind === 'image') return { type: 'image_url', image_url: { url: `data:${att.mime};base64,${bytesToBase64(u8)}` } }
  if (att.kind === 'pdf') {
    const pdf = await extractReadablePdf(u8)
    const text = truncate(pagesToText(pdf.pages), MAX_TEXT_CHARS)
    return { type: 'text', text: 'Attached PDF "' + att.name + '":\n\n' + text }
  }
  if (att.kind === 'audio') throw badRequest('Audio transcription is unavailable. Paste a transcript or use dictation.')
  if (isTextLike(att.mime, att.name)) {
    const text = new TextDecoder().decode(u8)
    return { type: 'text', text: `Attached file "${att.name}":\n\n${truncate(text, MAX_TEXT_CHARS)}` }
  }
  return {
    type: 'text',
    text: `[Attached file "${att.name}" (${att.mime}, ${Math.round(att.size / 1024)} KB) — its content can't be read directly; use read_attachment if available]`,
  }
}
