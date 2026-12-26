/** PDF → text per page with unpdf (a serverless build of pdf.js that runs in Workers). */
import { BrainError } from '../../contracts'
import { extractText, getDocumentProxy, getMeta } from 'unpdf'

export interface PdfText {
  pages: string[]
  totalPages: number
  title?: string
  author?: string
}

export function isPdf(bytes: Uint8Array, contentType = ''): boolean {
  if (contentType.includes('application/pdf')) return true
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 // %PDF
}

export async function extractPdf(bytes: Uint8Array, maxPages = 500): Promise<PdfText> {
  // pdf.js takes ownership of (and may detach) the buffer, so hand it a copy
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  try {
    const totalPages = pdf.numPages
    const { text } = await extractText(pdf, { mergePages: false })
    const pages = (text as string[]).slice(0, maxPages).map((p) => p.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim())
    let title: string | undefined
    let author: string | undefined
    try {
      const meta = await getMeta(pdf)
      const info = meta.info as Record<string, unknown>
      title = typeof info.Title === 'string' && info.Title.trim() ? info.Title.trim() : undefined
      author = typeof info.Author === 'string' && info.Author.trim() ? info.Author.trim() : undefined
    } catch {
      // metadata is optional
    }
    return { pages, totalPages, title, author }
  } finally {
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => undefined)
  }
}

// Passing a PDF to a provider can trigger third-party OCR. Extract the text layer here.
export async function extractReadablePdf(bytes: Uint8Array): Promise<PdfText> {
  let pdf: PdfText
  try {
    pdf = await extractPdf(bytes)
  } catch {
    throw new BrainError('bad_request', 'This PDF could not be read. Send an unlocked PDF or page images.', false, 422)
  }
  if (!pdf.pages.some((page) => page.trim())) {
    throw new BrainError('bad_request', 'This PDF has no readable text layer. Upload scanned pages as images or send a searchable PDF.', false, 422)
  }
  return pdf
}

/** A scanned PDF has pages but almost no text layer; it needs OCR. */
export function looksScanned(pdf: PdfText): boolean {
  const chars = pdf.pages.reduce((n, p) => n + p.replace(/\s/g, '').length, 0)
  return pdf.pages.length > 0 && chars / pdf.pages.length < 10
}

/** "Page 3\n…" blocks, optionally only a 1-based inclusive range. */
export function pagesToText(pages: string[], from = 1, to = pages.length): string {
  const out: string[] = []
  for (let i = Math.max(1, from); i <= Math.min(pages.length, to); i++) {
    const p = pages[i - 1]
    if (p?.trim()) out.push(`--- Page ${i} ---\n${p}`)
  }
  return out.join('\n\n')
}

/** Parses "3", "3-5", "10-" into a 1-based inclusive range. */
export function parsePageRange(spec: string, total: number): { from: number; to: number } | undefined {
  const m = /^\s*(\d+)\s*(?:(-)\s*(\d+)?)?\s*$/.exec(spec)
  if (!m) return undefined
  const from = Math.max(1, Number(m[1]))
  const to = m[2] ? (m[3] ? Number(m[3]) : total) : from
  if (from > total) return undefined
  return { from, to: Math.min(total, Math.max(from, to)) }
}
