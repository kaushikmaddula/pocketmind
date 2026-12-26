/**
 * Conversations + messages. Messages form a tree (parentId); a conversation's `headMessageId` picks the branch shown.
 * Editing a user message adds a sibling (new branch); regenerating adds a sibling assistant message.
 */
import { GENERATION_MODEL } from './generation'
import type { Conversation, Effort, Id, Message, Page, SearchHit } from '../../../shared/protocol'
import type { Db, SqlValue } from '../contracts'
import { newId } from './ids'
import { badRequest, fromJson, notFound, toJson } from './util'

type Row = Record<string, SqlValue>

export const DEFAULT_TITLE = 'New chat'

function s(v: SqlValue | undefined): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

export function rowToConversation(r: Row, messageCount?: number): Conversation {
  const c: Conversation = {
    id: r.id as string,
    title: r.title as string,
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number,
  }
  const assistantId = s(r.assistant_id)
  if (assistantId) c.assistantId = assistantId
  const projectId = s(r.project_id)
  if (projectId) c.projectId = projectId
  if (r.pinned) c.pinned = true
  if (r.archived) c.archived = true
  if (r.incognito) c.incognito = true
  const model = s(r.model)
  if (model) c.model = GENERATION_MODEL
  const effort = s(r.effort)
  if (effort) c.effort = effort as Effort
  const instructions = s(r.instructions)
  if (instructions) c.instructions = instructions
  const preview = s(r.preview)
  if (preview) c.preview = preview
  const branchOf = fromJson<Conversation['branchOf']>(r.branch_of)
  if (branchOf) c.branchOf = branchOf
  const head = s(r.head_message_id)
  if (head) c.headMessageId = head
  if (messageCount !== undefined) c.messageCount = messageCount
  return c
}

export function rowToMessage(r: Row): Message {
  const m: Message = {
    id: r.id as string,
    conversationId: r.conversation_id as string,
    role: r.role as Message['role'],
    text: r.text as string,
    status: r.status as Message['status'],
    createdAt: r.created_at as number,
  }
  const reasoning = s(r.reasoning)
  if (reasoning) m.reasoning = reasoning
  const parentId = s(r.parent_id)
  if (parentId) m.parentId = parentId
  const model = s(r.model)
  if (model) m.model = model
  const memoryNote = s(r.memory_note)
  if (memoryNote) m.memoryNote = memoryNote
  for (const [col, key] of [
    ['attachments', 'attachments'],
    ['citations', 'citations'],
    ['steps', 'steps'],
    ['artifacts', 'artifacts'],
    ['images', 'images'],
    ['usage', 'usage'],
    ['error', 'error'],
    ['feedback', 'feedback'],
  ] as const) {
    const v = fromJson<never>(r[col])
    if (v !== undefined) (m as unknown as Record<string, unknown>)[key] = v
  }
  return m
}

export function getConversation(db: Db, id: Id): Conversation | undefined {
  const r = db.one('SELECT * FROM conversations WHERE id = ?', id)
  if (!r) return undefined
  const count = db.one<{ n: number }>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', id)?.n ?? 0
  return rowToConversation(r, count)
}

export function createConversation(db: Db, init: Partial<Conversation>): Conversation {
  const now = Date.now()
  const id = init.id ?? newId()
  const title = init.title?.trim() || DEFAULT_TITLE
  db.run(
    `INSERT INTO conversations (id, title, created_at, updated_at, assistant_id, project_id, pinned, archived, incognito,
       model, effort, instructions, preview, branch_of, head_message_id, title_auto)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    title,
    init.createdAt ?? now,
    init.updatedAt ?? now,
    init.assistantId ?? null,
    init.projectId ?? null,
    init.pinned ? 1 : 0,
    init.archived ? 1 : 0,
    init.incognito ? 1 : 0,
    init.model ? GENERATION_MODEL : null,
    init.effort ?? null,
    init.instructions ?? null,
    init.preview ?? null,
    toJson(init.branchOf),
    init.headMessageId ?? null,
    init.title?.trim() ? 0 : 1,
  )
  return getConversation(db, id)!
}

const PATCHABLE: Record<string, (v: unknown) => SqlValue> = {
  title: (v) => {
    if (typeof v !== 'string' || !v.trim()) throw badRequest('title must be a non-empty string')
    return v.trim().slice(0, 200)
  },
  pinned: (v) => (v ? 1 : 0),
  archived: (v) => (v ? 1 : 0),
  incognito: (v) => (v ? 1 : 0),
  model: (v) => (v == null || v === '' ? null : GENERATION_MODEL),
  effort: (v) => {
    if (v == null || v === '') return null
    if (!['auto', 'quick', 'balanced', 'deep'].includes(String(v))) throw badRequest('effort must be auto, quick, balanced or deep')
    return String(v)
  },
  instructions: (v) => (v == null || v === '' ? null : String(v).slice(0, 20_000)),
  projectId: (v) => (v == null || v === '' ? null : String(v)),
  assistantId: (v) => (v == null || v === '' ? null : String(v)),
  headMessageId: (v) => (v == null || v === '' ? null : String(v)),
  preview: (v) => (v == null || v === '' ? null : String(v).slice(0, 300)),
}

const COLUMN: Record<string, string> = {
  projectId: 'project_id',
  assistantId: 'assistant_id',
  headMessageId: 'head_message_id',
}

/** Applies a partial update (unknown/readonly fields are ignored); returns the updated conversation. */
export function updateConversation(db: Db, id: Id, patch: Partial<Conversation> & { summary?: string; summaryUpto?: Id }): Conversation {
  if (!db.one('SELECT id FROM conversations WHERE id = ?', id)) throw notFound('Conversation')
  const sets: string[] = []
  const params: SqlValue[] = []
  for (const [k, v] of Object.entries(patch)) {
    const conv = PATCHABLE[k]
    if (!conv || v === undefined) continue
    const value = conv(v)
    if (k === 'headMessageId' && value && !db.one('SELECT id FROM messages WHERE id = ? AND conversation_id = ?', value, id)) {
      throw badRequest('headMessageId is not a message of this conversation')
    }
    sets.push(`${COLUMN[k] ?? k} = ?`)
    params.push(value)
    if (k === 'title') sets.push('title_auto = 0')
  }
  if (patch.summary !== undefined) {
    sets.push('summary = ?', 'summary_upto = ?')
    params.push(patch.summary, patch.summaryUpto ?? null)
  }
  if (sets.length) {
    sets.push('updated_at = ?')
    params.push(Date.now())
    db.run(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`, ...params, id)
  }
  return getConversation(db, id)!
}

/** Sets an automatic title only while the owner hasn't renamed the chat. Returns true when it changed. */
export function setAutoTitle(db: Db, id: Id, title: string): boolean {
  const clean = title.replace(/\s+/g, ' ').replace(/^["'“]+|["'”.]+$/g, '').trim().slice(0, 120)
  if (!clean) return false
  return db.run('UPDATE conversations SET title = ? WHERE id = ? AND title_auto = 1', clean, id).rowsWritten > 0
}

export function deleteConversation(db: Db, id: Id): void {
  db.tx(() => {
    const runs = db.all<{ id: string }>('SELECT id FROM runs WHERE conversation_id = ?', id)
    for (const r of runs) db.run('DELETE FROM run_events WHERE run_id = ?', r.id)
    db.run('DELETE FROM runs WHERE conversation_id = ?', id)
    db.run('DELETE FROM messages WHERE conversation_id = ?', id)
    db.run('DELETE FROM conversations WHERE id = ?', id)
  })
}

export function getConversationSummary(db: Db, id: Id): { summary?: string; upto?: Id } {
  const r = db.one<{ summary: string | null; summary_upto: string | null }>('SELECT summary, summary_upto FROM conversations WHERE id = ?', id)
  return { summary: r?.summary ?? undefined, upto: r?.summary_upto ?? undefined }
}

interface Cursor {
  p: number
  u: number
  i: string
}

export function listConversations(
  db: Db,
  opts: { projectId?: string; q?: string; cursor?: string; limit?: number; archived?: boolean },
): Page<Conversation> {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100)
  const where: string[] = [opts.archived ? 'archived = 1' : 'archived = 0']
  const params: SqlValue[] = []
  if (opts.projectId) {
    where.push('project_id = ?')
    params.push(opts.projectId)
  }
  if (opts.q?.trim()) {
    where.push("(title LIKE ? ESCAPE '\\' OR preview LIKE ? ESCAPE '\\')")
    const like = `%${opts.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    params.push(like, like)
  }
  if (opts.cursor) {
    let c: Cursor
    try {
      c = JSON.parse(atob(opts.cursor)) as Cursor
    } catch {
      throw badRequest('Bad cursor')
    }
    where.push('(pinned < ? OR (pinned = ? AND (updated_at < ? OR (updated_at = ? AND id < ?))))')
    params.push(c.p, c.p, c.u, c.u, c.i)
  }
  const rows = db.all(
    `SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
     FROM conversations c WHERE ${where.join(' AND ')} ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT ?`,
    ...params,
    limit + 1,
  )
  const items = rows.slice(0, limit).map((r) => rowToConversation(r, r.message_count as number))
  const page: Page<Conversation> = { items }
  if (rows.length > limit) {
    const last = rows[limit - 1]!
    page.nextCursor = btoa(JSON.stringify({ p: last.pinned as number, u: last.updated_at as number, i: last.id as string }))
  }
  return page
}

export function getMessage(db: Db, id: Id): Message | undefined {
  const r = db.one('SELECT * FROM messages WHERE id = ?', id)
  return r ? rowToMessage(r) : undefined
}

/** Messages of the branch ending at `headMessageId` (default: the conversation's head), oldest first. */
export function listMessages(db: Db, conversationId: Id, opts?: { headMessageId?: Id; limit?: number }): Message[] {
  const head =
    opts?.headMessageId ??
    db.one<{ h: string | null }>('SELECT head_message_id AS h FROM conversations WHERE id = ?', conversationId)?.h ??
    undefined
  if (!head) return []
  const rows = db.all(
    `WITH RECURSIVE chain(id, parent_id, depth) AS (
       SELECT id, parent_id, 0 FROM messages WHERE id = ? AND conversation_id = ?
       UNION ALL
       SELECT m.id, m.parent_id, c.depth + 1 FROM messages m JOIN chain c ON m.id = c.parent_id WHERE c.depth < 100000
     )
     SELECT messages.* FROM chain JOIN messages ON messages.id = chain.id ORDER BY chain.depth DESC`,
    head,
    conversationId,
  )
  const msgs = rows.map(rowToMessage)
  return opts?.limit ? msgs.slice(-opts.limit) : msgs
}

/** Every message of the conversation (all branches), oldest first. */
export function listAllMessages(db: Db, conversationId: Id): Message[] {
  return db.all('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, id', conversationId).map(rowToMessage)
}

/** Inserts a message as the new head of its conversation; fills id/createdAt when missing. */
export function appendMessage(db: Db, msg: Omit<Message, 'id' | 'createdAt'> & { id?: Id; createdAt?: number }): Message {
  const id = msg.id ?? newId()
  const createdAt = msg.createdAt ?? Date.now()
  const conv = db.one<{ id: string }>('SELECT id FROM conversations WHERE id = ?', msg.conversationId)
  if (!conv) throw notFound('Conversation')
  // No await between these writes: the DO commits them atomically (and nesting inside callers' tx stays safe).
  {
    db.run(
      `INSERT INTO messages (id, conversation_id, parent_id, role, text, reasoning, attachments, citations, steps, artifacts,
         images, model, usage, status, error, feedback, memory_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      msg.conversationId,
      msg.parentId ?? null,
      msg.role,
      msg.text ?? '',
      msg.reasoning ?? null,
      toJson(msg.attachments),
      toJson(msg.citations),
      toJson(msg.steps),
      toJson(msg.artifacts),
      toJson(msg.images),
      msg.model ?? null,
      toJson(msg.usage),
      msg.status,
      toJson(msg.error),
      toJson(msg.feedback),
      msg.memoryNote ?? null,
      createdAt,
      createdAt,
    )
    const preview = msg.text?.trim() ? msg.text.trim().replace(/\s+/g, ' ').slice(0, 200) : undefined
    db.run(
      'UPDATE conversations SET head_message_id = ?, updated_at = MAX(updated_at, ?), preview = COALESCE(?, preview) WHERE id = ?',
      id,
      createdAt,
      preview ?? null,
      msg.conversationId,
    )
  }
  return getMessage(db, id)!
}

const MESSAGE_COLUMNS: Record<string, [string, (v: unknown) => SqlValue]> = {
  text: ['text', (v) => String(v ?? '')],
  reasoning: ['reasoning', (v) => (v ? String(v) : null)],
  attachments: ['attachments', toJson],
  citations: ['citations', toJson],
  steps: ['steps', toJson],
  artifacts: ['artifacts', toJson],
  images: ['images', toJson],
  model: ['model', (v) => (v ? String(v) : null)],
  usage: ['usage', toJson],
  status: ['status', (v) => String(v)],
  error: ['error', toJson],
  feedback: ['feedback', toJson],
  memoryNote: ['memory_note', (v) => (v ? String(v) : null)],
  parentId: ['parent_id', (v) => (v ? String(v) : null)],
}

export function updateMessage(db: Db, id: Id, patch: Partial<Message>): void {
  const sets: string[] = []
  const params: SqlValue[] = []
  for (const [k, v] of Object.entries(patch)) {
    const col = MESSAGE_COLUMNS[k]
    if (!col) continue
    sets.push(`${col[0]} = ?`)
    params.push(col[1](v))
  }
  if (!sets.length) return
  sets.push('updated_at = ?')
  params.push(Date.now())
  db.run(`UPDATE messages SET ${sets.join(', ')} WHERE id = ?`, ...params, id)
  if (patch.text !== undefined) {
    const m = db.one<{ conversation_id: string; head: string | null }>(
      'SELECT m.conversation_id, c.head_message_id AS head FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ?',
      id,
    )
    if (m?.head === id && patch.text.trim()) {
      db.run('UPDATE conversations SET preview = ? WHERE id = ?', patch.text.trim().replace(/\s+/g, ' ').slice(0, 200), m.conversation_id)
    }
  }
}

/** Copies the branch ending at `fromMessageId` into a new conversation. */
export function branchConversation(db: Db, conversationId: Id, fromMessageId: Id): Conversation {
  const source = getConversation(db, conversationId)
  if (!source) throw notFound('Conversation')
  const branch = listMessages(db, conversationId, { headMessageId: fromMessageId })
  if (!branch.length) throw badRequest('fromMessageId is not a message of this conversation')
  {
    const conv = createConversation(db, {
      title: `${source.title} (branch)`,
      assistantId: source.assistantId,
      projectId: source.projectId,
      incognito: source.incognito,
      model: source.model,
      effort: source.effort,
      instructions: source.instructions,
      branchOf: { conversationId, messageId: fromMessageId },
    })
    let parent: Id | undefined
    for (const m of branch) {
      const { id: _id, conversationId: _c, parentId: _p, feedback: _f, ...rest } = m
      parent = appendMessage(db, { ...rest, conversationId: conv.id, parentId: parent, createdAt: m.createdAt }).id
    }
    return getConversation(db, conv.id)!
  }
}

/** FTS5 query from free text: every word must match (prefix match on the last one). */
export function ftsQuery(q: string): string | undefined {
  const words = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .slice(0, 12)
  if (!words.length) return undefined
  return words.map((w, i) => `"${w.replace(/"/g, '')}"${i === words.length - 1 ? '*' : ''}`).join(' ')
}

/** Keyword (FTS5, bm25-ranked) search over all messages, best first. */
export function searchMessages(db: Db, q: string, limit = 20, projectId?: string | null): SearchHit[] {
  const match = ftsQuery(q)
  if (!match) return []
  const rows = db.all<{ message_id: string; conversation_id: string; snip: string; rank: number; title: string; created_at: number }>(
    `SELECT f.message_id, f.conversation_id, snippet(messages_fts, 0, '', '', '…', 16) AS snip, bm25(messages_fts) AS rank,
            c.title, m.created_at
     FROM messages_fts f
     JOIN messages m ON m.id = f.message_id
     JOIN conversations c ON c.id = f.conversation_id
     WHERE messages_fts MATCH ? AND c.incognito = 0 ${projectId === undefined ? '' : 'AND c.project_id IS ?'}
     ORDER BY rank LIMIT ?`,
    match,
    ...(projectId === undefined ? [] : [projectId]),
    Math.min(Math.max(limit, 1), 100),
  )
  // bm25 is "lower is better" and negative; flip it into a 0..1 score.
  return rows.map((r) => ({
    conversationId: r.conversation_id,
    messageId: r.message_id,
    title: r.title,
    snippet: r.snip,
    score: Math.round((1 / (1 + Math.exp(r.rank))) * 1000) / 1000,
    createdAt: r.created_at,
  }))
}
