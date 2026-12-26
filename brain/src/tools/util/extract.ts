/**
 * One place that turns raw bytes (an attachment, a library file, a downloaded URL) into text the model can read:
 * PDF text layer (OCR through a vision model when the PDF is scanned), images described + transcribed by a vision
 * model, audio transcribed with Workers AI Whisper, Office files unzipped, everything text-like decoded.
 */
import { BrainError, type ToolContext } from '../../contracts'
import { htmlToMarkdown } from './html'
import { decodeText } from './net'
import { extractOffice, officeKind } from './office'
import { extractPdf, isPdf, looksScanned } from './pdf'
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

/** Cheap multimodal default; the owner's helper model is used instead when it can see images. */
export const DEFAULT_VISION_MODEL = 'google/gemini-2.5-flash-lite'

export async function visionModel(ctx: Pick<ToolContext, 'models' | 'settings'>): Promise<string> {
  try {
    const id = ctx.settings().helperModel
    const info = id ? await ctx.models.getModel(id) : undefined
    if (info?.inputModalities.includes('image')) return id
  } catch {
    // catalog unavailable → default
  }
  return DEFAULT_VISION_MODEL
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
    const pdf = await extractPdf(bytes)
    if (looksScanned(pdf)) {
      const text = await ocrPdf(ctx, bytes, meta.feature, pdf.totalPages)
      return { kind: 'pdf', text, title: pdf.title, totalPages: pdf.totalPages, method: 'OCR by a vision model (scanned PDF)' }
    }
    return { kind: 'pdf', text: pdf.pages.join('\n\n'), pages: pdf.pages, totalPages: pdf.totalPages, title: pdf.title }
  }
  if (mime.startsWith('image/')) {
    const text = await describeImage(ctx, `data:${mime};base64,${toBase64(bytes)}`, meta.question, meta.feature)
    return { kind: 'image', text, method: 'vision model description + transcription' }
  }
  if (mime.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|webm|aac|flac)$/i.test(meta.name)) {
    return { kind: 'audio', text: await transcribeAudio(ctx, bytes), method: 'Whisper transcription' }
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
  throw new BrainError('tool_error', `Can't read ${meta.name || 'this file'} (${mime || 'unknown type'}) — supported: PDF, images, audio, Word/PowerPoint/Excel, text and code files.`, false, 415)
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
  const model = await visionModel(ctx)
  const prompt =
    'Describe this image for someone who cannot see it, then transcribe ALL visible text exactly (keep numbers, ' +
    'amounts, dates, names and table structure; use Markdown tables for tabular content). Sections: "Description:" and "Text:" ' +
    '(write "Text: none" if there is no text).' +
    (question ? ` Pay special attention to what is needed to answer: ${question}` : '')
  const res = await ctx.models.complete({
    model,
    feature,
    maxTokens: 1500,
    temperature: 0,
    signal: ctx.signal,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }],
  })
  return res.text.trim()
}

/** Scanned PDFs: Gemini reads PDFs natively, so ask it for a page-by-page transcription. Capped to keep cost sane. */
async function ocrPdf(ctx: ExtractCtx, bytes: Uint8Array, feature: string, pages: number): Promise<string> {
  if (bytes.byteLength > 15 * 1024 * 1024 || pages > 40) {
    throw new BrainError('tool_error', `This PDF is scanned (no text layer) and too large to OCR here (${pages} pages).`, false, 413)
  }
  const res = await ctx.models.complete({
    model: DEFAULT_VISION_MODEL,
    feature,
    maxTokens: 16_000,
    temperature: 0,
    signal: ctx.signal,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Transcribe all text in this scanned PDF exactly, page by page. Start each page with "--- Page N ---". Use Markdown tables for tables. No commentary.' },
          { type: 'file', file: { filename: 'document.pdf', file_data: `data:application/pdf;base64,${toBase64(bytes)}` } },
        ],
      },
    ],
  })
  return res.text.trim()
}

/** Workers AI Whisper (large-v3-turbo); accepts base64 audio up to ~25 MB. */
async function transcribeAudio(ctx: ExtractCtx, bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength > 25 * 1024 * 1024) throw new BrainError('tool_error', 'Audio file is too large to transcribe (max 25 MB).', false, 413)
  const out = (await ctx.env.AI.run('@cf/openai/whisper-large-v3-turbo' as Parameters<Ai['run']>[0], { audio: toBase64(bytes) } as never)) as {
    text?: string
    segments?: { start: number; text: string }[]
  }
  if (out.segments?.length) {
    return out.segments
      .map((s) => `[${Math.floor(s.start / 60)}:${String(Math.floor(s.start % 60)).padStart(2, '0')}] ${s.text.trim()}`)
      .join('\n')
  }
  return (out.text ?? '').trim()
}
