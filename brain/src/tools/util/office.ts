/**
 * Plain text out of .docx / .pptx / .xlsx without a library: they are zip files of XML. A tiny zip reader (central
 * directory + DecompressionStream('deflate-raw'), both available in Workers) pulls the parts we need.
 */

interface ZipEntry {
  name: string
  method: number
  compressedSize: number
  offset: number
}

function readEntries(buf: Uint8Array): ZipEntry[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not a zip file')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const entries: ZipEntry[] = []
  const dec = new TextDecoder()
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break
    const method = view.getUint16(p + 10, true)
    const compressedSize = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const offset = view.getUint32(p + 42, true)
    entries.push({ name: dec.decode(buf.subarray(p + 46, p + 46 + nameLen)), method, compressedSize, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

async function readEntry(buf: Uint8Array, e: ZipEntry): Promise<string> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const nameLen = view.getUint16(e.offset + 26, true)
  const extraLen = view.getUint16(e.offset + 28, true)
  const start = e.offset + 30 + nameLen + extraLen
  const data = buf.subarray(start, start + e.compressedSize)
  if (e.method === 0) return new TextDecoder().decode(data)
  if (e.method !== 8) throw new Error(`unsupported zip compression ${e.method}`)
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return await new Response(stream).text()
}

const xmlText = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')

/** Word: paragraphs from w:p, text from w:t, tabs and breaks kept. */
function docxText(xml: string): string {
  return xml
    .split(/<\/w:p>/)
    .map((p) =>
      xmlText(
        p
          .replace(/<w:tab\/>/g, '\t')
          .replace(/<w:br[^>]*\/>/g, '\n')
          .replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g, '\u0000$1\u0000')
          .split('\u0000')
          .filter((_, i) => i % 2 === 1)
          .join(''),
      ),
    )
    .map((p) => p.trim())
    .filter(Boolean)
    .join('\n\n')
}

function drawingText(xml: string): string {
  return xml
    .split(/<\/a:p>/)
    .map((p) => xmlText([...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join('')).trim())
    .filter(Boolean)
    .join('\n')
}

function sheetToCsv(xml: string, shared: string[]): string {
  const rows: string[] = []
  for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = []
    for (const c of (row[1] ?? '').matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? ''
      const col = /r="([A-Z]+)\d+"/.exec(attrs)?.[1]
      if (col) {
        const idx = [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
        while (cells.length < idx) cells.push('')
      }
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? /<t[^>]*>([\s\S]*?)<\/t>/.exec(c[2] ?? '')?.[1] ?? ''
      const val = /t="s"/.test(attrs) ? (shared[Number(v)] ?? '') : xmlText(v)
      cells.push(/[",\n]/.test(val) ? `"${val.replace(/"/g, '""')}"` : val)
    }
    rows.push(cells.join(','))
  }
  return rows.join('\n')
}

export type OfficeKind = 'docx' | 'pptx' | 'xlsx'

export function officeKind(name: string, mime: string): OfficeKind | undefined {
  const n = name.toLowerCase()
  if (n.endsWith('.docx') || mime.includes('wordprocessingml')) return 'docx'
  if (n.endsWith('.pptx') || mime.includes('presentationml')) return 'pptx'
  if (n.endsWith('.xlsx') || mime.includes('spreadsheetml')) return 'xlsx'
  return undefined
}

/** Extracts readable text. Slides and sheets come back as "--- Slide 2 ---" / "--- Sheet 1 ---" sections. */
export async function extractOffice(bytes: Uint8Array, kind: OfficeKind): Promise<string> {
  const entries = readEntries(bytes)
  const get = (name: string) => entries.find((e) => e.name === name)
  if (kind === 'docx') {
    const doc = get('word/document.xml')
    if (!doc) throw new Error('word/document.xml missing')
    return docxText(await readEntry(bytes, doc))
  }
  if (kind === 'pptx') {
    const slides = entries
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name))
      .sort((a, b) => Number(/(\d+)\.xml$/.exec(a.name)?.[1]) - Number(/(\d+)\.xml$/.exec(b.name)?.[1]))
    const out: string[] = []
    for (const [i, s] of slides.entries()) out.push(`--- Slide ${i + 1} ---\n${drawingText(await readEntry(bytes, s))}`)
    return out.join('\n\n')
  }
  const sharedEntry = get('xl/sharedStrings.xml')
  const shared = sharedEntry
    ? [...(await readEntry(bytes, sharedEntry)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
        xmlText([...(m[1] ?? '').matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]).join('')),
      )
    : []
  const sheets = entries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a.name)?.[1]) - Number(/(\d+)\.xml$/.exec(b.name)?.[1]))
  const out: string[] = []
  for (const [i, s] of sheets.entries()) out.push(`--- Sheet ${i + 1} ---\n${sheetToCsv(await readEntry(bytes, s), shared)}`)
  return out.join('\n\n')
}
