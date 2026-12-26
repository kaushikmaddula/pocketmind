/**
 * POST /v1/import/web-backup: the v1 web app's backup file (src/lib/backup.ts `BackupFile`, version 1).
 * Core imports conversations + messages (with attachments and generated images); modules import the rest
 * (memories, assistants…) through `onImport`. Re-importing the same file is a no-op for rows that already exist.
 */
import { GENERATION_MODEL } from './generation'
import type { Attachment, Citation, ImportResult, Message, Usage } from '../../../shared/protocol'
import type { BrainModule, Db, Files, RouteContext } from '../contracts'
import { saveAttachment } from './attachments'
import { badRequest, isObj, parseDataUrl } from './util'

type J = Record<string, unknown>

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const s = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const n = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** "openrouter:anthropic/claude-x" → "anthropic/claude-x" */
function modelFromKey(key: unknown): string | undefined {
  const k = s(key)
  if (!k) return undefined
  const i = k.indexOf(':')
  return i > 0 && !k.slice(0, i).includes('/') ? k.slice(i + 1) : k
}

function mapUsage(u: unknown): Usage | undefined {
  if (!isObj(u)) return undefined
  const out: Usage = { inputTokens: n(u.inputTokens) ?? 0, outputTokens: n(u.outputTokens) ?? 0, costUsd: n(u.costUsd) ?? 0 }
  const r = n(u.reasoningTokens)
  if (r) out.reasoningTokens = r
  const c = n(u.cachedInputTokens)
  if (c) out.cachedTokens = c
  return out
}

function mapStatus(v: unknown): Message['status'] {
  if (v === 'error') return 'error'
  if (v === 'stopped' || v === 'streaming') return 'stopped'
  return 'complete'
}

async function importFiles(db: Db, files: Files, list: unknown, image: boolean): Promise<Attachment[]> {
  const out: Attachment[] = []
  for (const raw of arr(list)) {
    if (!isObj(raw) || typeof raw.blob !== 'string') continue
    const parsed = parseDataUrl(raw.blob)
    if (!parsed || !parsed.bytes.byteLength) continue
    const mime = s(raw.mimeType) ?? parsed.mime
    const name = s(raw.name) ?? (image ? `image.${mime.split('/')[1] ?? 'png'}` : 'file')
    try {
      out.push(await saveAttachment(db, files, parsed.bytes, mime, name))
    } catch {
      // too large or unreadable: skip the file, keep the message
    }
  }
  return out
}

export function assertBackup(raw: unknown): J {
  if (!isObj(raw) || raw.app !== 'pocketmind') throw badRequest('This isn’t a PocketMind backup')
  if (typeof raw.version !== 'number' || raw.version > 1) throw badRequest('This backup was made by a newer version of PocketMind')
  return raw
}

export async function importWebBackup(ctx: RouteContext, modules: BrainModule[], raw: unknown): Promise<ImportResult> {
  const backup = assertBackup(raw)
  const { db, files } = ctx
  const result: ImportResult = { conversations: 0, messages: 0, memories: 0, assistants: 0 }

  const convs = arr(backup.conversations).filter(
    (c): c is J => isObj(c) && typeof c.id === 'string' && typeof c.title === 'string' && typeof c.createdAt === 'number',
  )
  const byConv = new Map<string, J[]>()
  for (const m of arr(backup.messages)) {
    if (!isObj(m) || typeof m.id !== 'string' || typeof m.conversationId !== 'string') continue
    if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || typeof m.createdAt !== 'number') continue
    const list = byConv.get(m.conversationId) ?? []
    list.push(m)
    byConv.set(m.conversationId, list)
  }

  for (const c of convs) {
    const id = c.id as string
    if (db.one('SELECT id FROM conversations WHERE id = ?', id)) continue
    const msgs = (byConv.get(id) ?? []).sort((a, b) => (a.createdAt as number) - (b.createdAt as number))
    // Files first (async); then all rows for this conversation in one synchronous block (atomic in the DO).
    const prepared: { m: J; attachments: Attachment[]; images: Attachment[] }[] = []
    for (const m of msgs) {
      prepared.push({ m, attachments: await importFiles(db, files, m.attachments, false), images: await importFiles(db, files, m.images, true) })
    }
    const summary = isObj(c.summary) ? c.summary : undefined
    db.run(
      `INSERT INTO conversations (id, title, created_at, updated_at, assistant_id, pinned, incognito, instructions, model,
         summary, summary_upto, title_auto)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      id,
      (c.title as string).slice(0, 200) || 'Imported chat',
      c.createdAt as number,
      n(c.updatedAt) ?? (c.createdAt as number),
      s(c.assistantId) ?? null,
      c.pinned ? 1 : 0,
      c.memoryEnabled === false ? 1 : 0,
      s(c.systemPrompt) ?? null,
      c.modelKey ? GENERATION_MODEL : null,
      summary ? (s(summary.text) ?? null) : null,
      summary ? (s(summary.upToMessageId) ?? null) : null,
    )
    result.conversations++
    let parent: string | null = null
    let preview: string | undefined
    for (const { m, attachments, images } of prepared) {
      if (db.one('SELECT id FROM messages WHERE id = ?', m.id as string)) continue
      const citations = arr(m.citations).filter((x): x is Citation => isObj(x) && typeof x.url === 'string')
      const error = m.status === 'error' ? { code: 'provider_error', message: s(m.error) ?? 'Error' } : undefined
      db.run(
        `INSERT INTO messages (id, conversation_id, parent_id, role, text, reasoning, attachments, citations, images, model,
           usage, status, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.id as string,
        id,
        parent,
        m.role as string,
        m.content as string,
        s(m.reasoning) ?? null,
        attachments.length ? JSON.stringify(attachments) : null,
        citations.length ? JSON.stringify(citations) : null,
        images.length ? JSON.stringify(images) : null,
        m.role === 'assistant' ? (modelFromKey(m.modelKey) ?? null) : null,
        m.usage ? JSON.stringify(mapUsage(m.usage)) : null,
        mapStatus(m.status),
        error ? JSON.stringify(error) : null,
        m.createdAt as number,
        m.createdAt as number,
      )
      parent = m.id as string
      if ((m.content as string).trim()) preview = (m.content as string).trim().replace(/\s+/g, ' ').slice(0, 200)
      result.messages++
    }
    db.run('UPDATE conversations SET head_message_id = ?, preview = ? WHERE id = ?', parent, preview ?? null, id)
  }

  for (const mod of modules) {
    if (!mod.onImport) continue
    try {
      const part = await mod.onImport(backup, ctx)
      result.conversations += part.conversations ?? 0
      result.messages += part.messages ?? 0
      result.memories += part.memories ?? 0
      result.assistants += part.assistants ?? 0
    } catch (err) {
      console.error(`import in ${mod.name} failed`, err)
    }
  }
  return result
}
