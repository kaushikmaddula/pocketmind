import type { Attachment, ModelInfo } from '@/lib/types'
import { blobToDataUrl, blobToText } from './encoding'
import type { ChatRequestMessage } from './types'

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; name: string; mimeType: string; dataUrl: string }
  | { type: 'file'; name: string; mimeType: string; dataUrl: string }

const TEXT_MIME = /^text\/|^application\/(json|xml|yaml|x-yaml|javascript|typescript|x-sh|sql|toml|x-ndjson)/i
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sh|sql)$/i
const MAX_INLINE_CHARS = 100_000

function omitted(att: Attachment): ContentPart {
  return { type: 'text', text: `[Attachment "${att.name}" omitted: this model can't read this file type]` }
}

/**
 * Encoded attachments by id, so re-sending a chat's history doesn't re-read and re-base64 every image/PDF each
 * turn (Dexie hands back new Blob objects per read, so the id is the stable key). LRU, capped by count and size.
 */
const MAX_CACHED = 24
const MAX_CACHED_CHARS = 16_000_000
const encoded = new Map<string, { value: Promise<string>; size: number }>()
let encodedChars = 0

function evictEncoded(): void {
  for (const [key, entry] of encoded) {
    if (encoded.size <= MAX_CACHED && encodedChars <= MAX_CACHED_CHARS) return
    encoded.delete(key)
    encodedChars -= entry.size
  }
}

function cachedEncoding(key: string, encode: () => Promise<string>): Promise<string> {
  const hit = encoded.get(key)
  if (hit) {
    encoded.delete(key)
    encoded.set(key, hit)
    return hit.value
  }
  const entry = { value: encode(), size: 0 }
  encoded.set(key, entry)
  entry.value.then(
    (s) => {
      if (encoded.get(key) !== entry) return
      if (s.length > MAX_CACHED_CHARS) {
        encoded.delete(key)
        return
      }
      entry.size = s.length
      encodedChars += s.length
      evictEncoded()
    },
    () => {
      if (encoded.get(key) === entry) encoded.delete(key)
    },
  )
  evictEncoded()
  return entry.value
}

export function clearEncodingCache(): void {
  encoded.clear()
  encodedChars = 0
}

function dataUrlOf(att: Attachment, mimeType: string): Promise<string> {
  return cachedEncoding(`url:${att.id}:${att.size}:${mimeType}`, () => blobToDataUrl(att.blob, mimeType))
}

function inlineText(att: Attachment): Promise<string> {
  return cachedEncoding(`text:${att.id}:${att.size}`, async () => {
    let text = await blobToText(att.blob)
    if (text.length > MAX_INLINE_CHARS) text = `${text.slice(0, MAX_INLINE_CHARS)}\n[truncated]`
    return `File: ${att.name}\n\`\`\`\n${text}\n\`\`\``
  })
}

async function attachmentPart(att: Attachment, model: ModelInfo): Promise<ContentPart> {
  const accepts = model.inputModalities
  const mimeType = att.mimeType || att.blob.type || 'application/octet-stream'
  if (att.kind === 'image' || mimeType.startsWith('image/')) {
    if (!accepts.includes('image')) return omitted(att)
    return { type: 'image', name: att.name, mimeType, dataUrl: await dataUrlOf(att, mimeType) }
  }
  if (mimeType === 'application/pdf') {
    if (!accepts.includes('file')) return omitted(att)
    return { type: 'file', name: att.name, mimeType, dataUrl: await dataUrlOf(att, mimeType) }
  }
  if (att.kind !== 'audio' && (TEXT_MIME.test(mimeType) || TEXT_EXT.test(att.name))) {
    return { type: 'text', text: await inlineText(att) }
  }
  if (att.kind === 'file' && accepts.includes('file')) {
    return { type: 'file', name: att.name, mimeType, dataUrl: await dataUrlOf(att, mimeType) }
  }
  return omitted(att)
}

/**
 * Text first, then attachments (images → image parts, PDFs → file parts, text files inlined).
 * Attachments the model can't read become a short text note instead of a request the provider would reject.
 */
export async function userContentParts(message: ChatRequestMessage, model: ModelInfo): Promise<ContentPart[]> {
  const parts: ContentPart[] = []
  if (message.content) parts.push({ type: 'text', text: message.content })
  for (const att of message.attachments ?? []) parts.push(await attachmentPart(att, model))
  return parts
}

export function onlyText(parts: ContentPart[]): string | undefined {
  if (!parts.every((p) => p.type === 'text')) return undefined
  return parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n')
}
