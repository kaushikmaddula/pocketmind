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

async function attachmentPart(att: Attachment, model: ModelInfo): Promise<ContentPart> {
  const accepts = model.inputModalities
  const mimeType = att.mimeType || att.blob.type || 'application/octet-stream'
  if (att.kind === 'image' || mimeType.startsWith('image/')) {
    if (!accepts.includes('image')) return omitted(att)
    return { type: 'image', name: att.name, mimeType, dataUrl: await blobToDataUrl(att.blob, mimeType) }
  }
  if (mimeType === 'application/pdf') {
    if (!accepts.includes('file')) return omitted(att)
    return { type: 'file', name: att.name, mimeType, dataUrl: await blobToDataUrl(att.blob, mimeType) }
  }
  if (att.kind !== 'audio' && (TEXT_MIME.test(mimeType) || TEXT_EXT.test(att.name))) {
    let text = await blobToText(att.blob)
    if (text.length > MAX_INLINE_CHARS) text = `${text.slice(0, MAX_INLINE_CHARS)}\n[truncated]`
    return { type: 'text', text: `File: ${att.name}\n\`\`\`\n${text}\n\`\`\`` }
  }
  if (att.kind === 'file' && accepts.includes('file')) {
    return { type: 'file', name: att.name, mimeType, dataUrl: await blobToDataUrl(att.blob, mimeType) }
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
