/** Extract text locally from supported documents and use the pinned vision model for image input. */
import { GENERATION_MODEL } from '../../core/generation'
import { BrainError, type ToolContext } from '../../contracts'
import { htmlToMarkdown } from './html'
import { decodeText } from './net'
import { extractOffice, officeKind } from './office'
import { extractReadablePdf, isPdf } from './pdf'
import { toBase64 } from './text'

export type ExtractCtx = Pick<ToolContext, 'models' | 'settings' | 'env' | 'signal'>

export interface Extracted {
  kind: 'pdf' | 'image' | 'audio' | 'office' | 'html' | 'text'
  text: string
  title?: string
  /** PDFs: text per page (1-based index = page) */
  pages?: string[]
  totalPages?: number
  /** how the text was obtained when it wasn't a plain read ("vision model description", "OCR"…) */
  method?: string
}

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|sh|sql|srt|vtt|ics|vcf|env\.example)$/i

export function isTextLike(mime: string, name = ''): boolean {
  return (
    mime.startsWith('text/') ||
    /(json|xml|yaml|csv|javascript|typescript|x-sh|sql|markdown)/.test(mime) ||
    TEXT_EXT.test(name)
  )
}

export async function extractBytes(
  ctx: ExtractCtx,
  bytes: Uint8Array,
  meta: { mime: string; name: string; question?: string; feature: string; sourceUrl?: string },
): Promise<Extracted> {
  const mime = (meta.mime || '').toLowerCase()
  if (isPdf(bytes, mime)) {
    const pdf = await extractReadablePdf(bytes)
    return { kind: 'pdf', text: pdf.pages.join('\n\n'), pages: pdf.pages, totalPages: pdf.totalPages, title: pdf.title }
  }
  if (mime.startsWith('image/')) {
    const text = await describeImage(ctx, `data:${mime};base64,${toBase64(bytes)}`, meta.question, meta.feature)
    return { kind: 'image', text, method: 'vision model description + transcription' }
  }
  if (mime.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|webm|aac|flac)$/i.test(meta.name)) {
    throw new BrainError('tool_error', 'Audio transcription is unavailable. Paste a transcript or use dictation.', false, 415)
  }
  const office = officeKind(meta.name, mime)
  if (office) {
    try {
      return { kind: 'office', text: await extractOffice(bytes, office) }
    } catch (e) {
      throw new BrainError('tool_error', `Could not read ${meta.name}: ${(e as Error).message}`, false, 422)
    }
  }
  if (mime.includes('html') || /\.html?$/i.test(meta.name)) {
    const page = htmlToMarkdown(decodeText(bytes, mime), meta.sourceUrl ?? 'https://example.invalid/')
    return { kind: 'html', text: page.markdown, title: page.title }
  }
  if (isTextLike(mime, meta.name) || looksLikeText(bytes)) {
    let text = decodeText(bytes, mime)
    if (mime.includes('json') || /\.json$/i.test(meta.name)) {
      try {
        text = JSON.stringify(JSON.parse(text), null, 2)
      } catch {
        // leave as is
      }
    }
    return { kind: 'text', text }
  }
  throw new BrainError('tool_error', `Can't read ${meta.name || 'this file'} (${mime || 'unknown type'}) — supported: text PDFs, images, Word/PowerPoint/Excel, text and code files.`, false, 415)
}

/** heuristic: mostly printable UTF-8 in the first 4 KB */
function looksLikeText(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 4096)
  if (!head.length) return false
  let bad = 0
  for (const b of head) if (b === 0 || (b < 9 && b !== 0)) bad++
  return bad / head.length < 0.01
}

export async function describeImage(ctx: ExtractCtx, dataUrl: string, question: string | undefined, feature: string): Promise<string> {
  const prompt =
    'Describe this image for someone who cannot see it, then transcribe ALL visible text exactly (keep numbers, ' +
    'amounts, dates, names and table structure; use Markdown tables for tabular content). Sections: "Description:" and "Text:" ' +
    '(write "Text: none" if there is no text).' +
    (question ? ` Pay special attention to what is needed to answer: ${question}` : '')
  const res = await ctx.models.complete({
    model: GENERATION_MODEL,
    feature,
    maxTokens: 1500,
    temperature: 0,
    signal: ctx.signal,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }],
  })
  return res.text.trim()
}
