/**
 * read_attachment: text out of files attached in this conversation, for models that can't take PDFs/images/audio
 * natively (or when a file is too big to inline). Extracted text is cached per attachment.
 */
import type { Attachment } from '../../../shared/protocol'
import type { Db, Tool, ToolContext } from '../contracts'
import { getAttachment, listMessages } from '../core/api'
import { attachmentBytes } from './util/attachments'
import { extractBytes, type Extracted } from './util/extract'
import { pagesToText, parsePageRange } from './util/pdf'
import { hybridScores } from './util/rank'
import { chunkText, clip, int, oneLine, selectRelevant, str, TOOL_OUTPUT_LIMIT } from './util/text'

export const ATTACHMENT_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS tools_attachment_text (
    attachment_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    pages TEXT,
    method TEXT,
    created_at INTEGER NOT NULL
  )`,
]

function cached(db: Db, id: string): Extracted | undefined {
  try {
    const r = db.one<{ kind: Extracted['kind']; text: string; pages: string | null; method: string | null }>(
      'SELECT kind, text, pages, method FROM tools_attachment_text WHERE attachment_id = ?',
      id,
    )
    if (!r) return undefined
    const pages = r.pages ? (JSON.parse(r.pages) as string[]) : undefined
    return { kind: r.kind, text: r.text, pages, totalPages: pages?.length, method: r.method ?? undefined }
  } catch {
    return undefined
  }
}

function store(db: Db, id: string, ex: Extracted, now: number): void {
  try {
    if (ex.text.length > 1_500_000) return
    db.run(
      'INSERT OR REPLACE INTO tools_attachment_text (attachment_id, kind, text, pages, method, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      ex.kind,
      ex.text,
      ex.pages ? JSON.stringify(ex.pages) : null,
      ex.method ?? null,
      now,
    )
  } catch {
    // best effort
  }
}

/** Attachments in this conversation, newest first (deduped). */
export function conversationAttachments(ctx: Pick<ToolContext, 'db' | 'conversationId'>): Attachment[] {
  if (!ctx.conversationId) return []
  let messages: ReturnType<typeof listMessages> = []
  try {
    messages = listMessages(ctx.db, ctx.conversationId)
  } catch {
    return []
  }
  const seen = new Set<string>()
  const out: Attachment[] = []
  for (const m of [...messages].reverse()) {
    for (const a of m.attachments ?? []) {
      if (seen.has(a.id)) continue
      seen.add(a.id)
      out.push(a)
    }
  }
  return out
}

export async function extractAttachment(ctx: ToolContext, att: Attachment, question?: string): Promise<Extracted> {
  const focused = att.kind === 'image' && question
  if (!focused) {
    const hit = cached(ctx.db, att.id)
    if (hit) return hit
  }
  const bytes = await attachmentBytes(ctx, att)
  const ex = await extractBytes(ctx, bytes, { mime: att.mime, name: att.name, question, feature: 'read_attachment' })
  if (!focused) store(ctx.db, att.id, ex, ctx.now().getTime())
  return ex
}

export const readAttachment: Tool = {
  name: 'read_attachment',
  description:
    'Read a file the owner attached in this conversation and get its text: PDFs (page by page), Word/PowerPoint/' +
    'Excel, text/code/CSV files, images (described, with all visible text transcribed — receipts, screenshots, ' +
    'documents) and audio (transcribed). Use it when you need a file\'s contents and can\'t see the file directly. ' +
    'Without `attachmentId` it reads the most recent attachment and lists the others.',
  parameters: {
    type: 'object',
    properties: {
      attachmentId: { type: 'string', description: 'Which attachment (id). Default: the most recent one.' },
      question: { type: 'string', description: 'What you need from it; long files are cut to the relevant parts, images are read with this in mind.' },
      pages: { type: 'string', description: 'PDFs: page or range, e.g. "2" or "5-9".' },
      part: { type: 'integer', minimum: 1, description: 'Sequential part to read for long files (1 = start).' },
    },
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => (str(args.attachmentId) ? `Reading attachment ${str(args.attachmentId)}` : 'Reading the attachment'),
  available: (ctx) => Boolean(ctx.conversationId),
  async run(args, ctx) {
    const all = conversationAttachments(ctx)
    const wanted = str(args.attachmentId)
    let att = wanted ? all.find((a) => a.id === wanted) : all[0]
    if (!att && wanted) {
      try {
        att = getAttachment(ctx.db, wanted)
      } catch {
        // not found
      }
    }
    if (!att) {
      return {
        content: all.length
          ? `No attachment "${wanted}". Attachments in this chat:\n${all.map((a) => `- ${a.name} (${a.kind}, ${a.mime}) id=${a.id}`).join('\n')}`
          : 'There are no attachments in this conversation.',
        isError: true,
      }
    }
    const question = str(args.question)
    const ex = await extractAttachment(ctx, att, question || undefined)
    const others = all.filter((a) => a.id !== att.id)
    const header = `# ${att.name}\n${att.kind} · ${att.mime} · ${Math.round(att.size / 1024)} KB${ex.totalPages ? ` · ${ex.totalPages} pages` : ''}${ex.method ? ` · ${ex.method}` : ''}\n\n`
    let body = ex.pages ? pagesToText(ex.pages) : ex.text
    let footer = ''
    const pages = str(args.pages)
    if (pages && ex.pages) {
      const range = parsePageRange(pages, ex.pages.length)
      if (!range) return { content: `${header}Page range "${pages}" is outside 1–${ex.pages.length}.`, isError: true }
      body = pagesToText(ex.pages, range.from, range.to)
      footer = `\n\n[Pages ${range.from}–${range.to} of ${ex.pages.length}]`
    }
    const budget = TOOL_OUTPUT_LIMIT - header.length - 500
    if (body.length > budget) {
      if (question) {
        const scores = await hybridScores(ctx.models, question, chunkText(body, 900), { maxEmbed: 400 })
        body = selectRelevant(body, question, budget, scores)
        footer += `\n\n[Long file: showing the parts most relevant to "${oneLine(question, 80)}".]`
      } else {
        const parts = chunkText(body, budget)
        const n = Math.min(int(args.part, 1, 1, 100_000), parts.length)
        body = parts[n - 1] ?? ''
        footer += `\n\n[Part ${n} of ${parts.length}.${n < parts.length ? ` Call again with part=${n + 1}, or pass a question or pages.` : ''}]`
      }
    }
    if (others.length) footer += `\n\nOther attachments in this chat: ${others.map((a) => `${a.name} (id=${a.id})`).join(', ')}`
    return { content: clip(`${header}${body || '(no text found)'}${footer}`), display: `Read **${att.name}**${ex.method ? ` (${ex.method})` : ''}` }
  },
}
