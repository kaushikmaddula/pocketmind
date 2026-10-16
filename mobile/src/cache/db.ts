/**
 * Offline cache (expo-sqlite): conversations + messages stay readable without a connection, and sends
 * made offline wait in an outbox until the Brain is reachable. The Brain stays the source of truth; this
 * is a mirror that is refreshed whenever the app talks to it.
 *
 * The SQL layer is injected (`SqlDb`) so the same code runs against node:sqlite in unit tests.
 */
import type { ChatRequest, Conversation, Message } from '@shared/protocol'
import type { UploadFile } from '@/api/transport'

export interface SqlDb {
  execAsync(sql: string): Promise<void>
  runAsync(sql: string, params: (string | number | null)[]): Promise<unknown>
  getAllAsync<T>(sql: string, params: (string | number | null)[]): Promise<T[]>
}

/** A message the owner sent while offline (or that failed to send), waiting for the Brain. */
export interface QueuedSend {
  /** also used as the ChatRequest.clientRequestId, so a retry never double-sends */
  id: string
  /** real conversation id, or a `local-…` id for a chat that doesn't exist on the Brain yet */
  conversationId: string
  request: ChatRequest
  /** files to upload just before sending */
  files: UploadFile[]
  createdAt: number
  attempts: number
  lastError?: string
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY NOT NULL,
  json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  project_id TEXT
);
CREATE INDEX IF NOT EXISTS conversations_updated ON conversations (updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id, created_at);
CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`

export class Cache {
  private ready: Promise<void> | null = null

  constructor(private readonly db: SqlDb) {}

  init(): Promise<void> {
    this.ready ??= this.db.execAsync(SCHEMA)
    return this.ready
  }

  // ── conversations

  async listConversations(projectId?: string): Promise<Conversation[]> {
    await this.init()
    const rows = projectId
      ? await this.db.getAllAsync<{ json: string }>('SELECT json FROM conversations WHERE project_id = ? ORDER BY updated_at DESC', [projectId])
      : await this.db.getAllAsync<{ json: string }>('SELECT json FROM conversations ORDER BY updated_at DESC', [])
    return rows.map((r) => JSON.parse(r.json) as Conversation)
  }

  async getConversation(id: string): Promise<Conversation | null> {
    await this.init()
    const rows = await this.db.getAllAsync<{ json: string }>('SELECT json FROM conversations WHERE id = ?', [id])
    return rows[0] ? (JSON.parse(rows[0].json) as Conversation) : null
  }

  async saveConversation(c: Conversation): Promise<void> {
    await this.init()
    await this.db.runAsync('INSERT OR REPLACE INTO conversations (id, json, updated_at, pinned, project_id) VALUES (?, ?, ?, ?, ?)', [
      c.id,
      JSON.stringify(c),
      c.updatedAt,
      c.pinned ? 1 : 0,
      c.projectId ?? null,
    ])
  }

  /**
   * Mirror a full list from the Brain. With `prune`, cached chats the Brain no longer has are removed
   * (except local, not-yet-sent chats).
   */
  async saveConversations(list: Conversation[], options: { prune?: boolean } = {}): Promise<void> {
    await this.init()
    for (const c of list) await this.saveConversation(c)
    if (options.prune) {
      const keep = new Set(list.map((c) => c.id))
      const rows = await this.db.getAllAsync<{ id: string }>('SELECT id FROM conversations', [])
      for (const { id } of rows) if (!keep.has(id) && !id.startsWith('local-')) await this.deleteConversation(id)
    }
  }

  async deleteConversation(id: string): Promise<void> {
    await this.init()
    await this.db.runAsync('DELETE FROM conversations WHERE id = ?', [id])
    await this.db.runAsync('DELETE FROM messages WHERE conversation_id = ?', [id])
  }

  // ── messages

  async getMessages(conversationId: string): Promise<Message[]> {
    await this.init()
    const rows = await this.db.getAllAsync<{ json: string }>('SELECT json FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC', [conversationId])
    return rows.map((r) => JSON.parse(r.json) as Message)
  }

  /** `replace` = this is the whole conversation (drops cached messages that are gone, e.g. after an edit). */
  async saveMessages(conversationId: string, messages: Message[], options: { replace?: boolean } = {}): Promise<void> {
    await this.init()
    if (options.replace) await this.db.runAsync('DELETE FROM messages WHERE conversation_id = ?', [conversationId])
    for (const m of messages) {
      await this.db.runAsync('INSERT OR REPLACE INTO messages (id, conversation_id, json, created_at) VALUES (?, ?, ?, ?)', [m.id, conversationId, JSON.stringify(m), m.createdAt])
    }
  }

  async deleteMessage(id: string): Promise<void> {
    await this.init()
    await this.db.runAsync('DELETE FROM messages WHERE id = ?', [id])
  }

  /** A local chat got its real id from the Brain: move its cached rows over. */
  async renameConversation(fromId: string, toId: string): Promise<void> {
    await this.init()
    const conv = await this.getConversation(fromId)
    await this.db.runAsync('DELETE FROM conversations WHERE id = ?', [fromId])
    if (conv) await this.saveConversation({ ...conv, id: toId })
    const messages = await this.getMessages(fromId)
    await this.db.runAsync('DELETE FROM messages WHERE conversation_id = ?', [fromId])
    await this.saveMessages(
      toId,
      messages.map((m) => ({ ...m, conversationId: toId })),
    )
    for (const item of await this.outbox(fromId)) {
      await this.enqueue({ ...item, conversationId: toId, request: { ...item.request, conversationId: toId } })
    }
  }

  // ── outbox

  async enqueue(item: QueuedSend): Promise<void> {
    await this.init()
    await this.db.runAsync('INSERT OR REPLACE INTO outbox (id, conversation_id, json, created_at) VALUES (?, ?, ?, ?)', [item.id, item.conversationId, JSON.stringify(item), item.createdAt])
  }

  async outbox(conversationId?: string): Promise<QueuedSend[]> {
    await this.init()
    const rows = conversationId
      ? await this.db.getAllAsync<{ json: string }>('SELECT json FROM outbox WHERE conversation_id = ? ORDER BY created_at ASC', [conversationId])
      : await this.db.getAllAsync<{ json: string }>('SELECT json FROM outbox ORDER BY created_at ASC', [])
    return rows.map((r) => JSON.parse(r.json) as QueuedSend)
  }

  async dequeue(id: string): Promise<void> {
    await this.init()
    await this.db.runAsync('DELETE FROM outbox WHERE id = ?', [id])
  }

  // ── housekeeping

  /** Forget everything (unpairing, switching Brains). */
  async clear(): Promise<void> {
    await this.init()
    await this.db.execAsync('DELETE FROM conversations; DELETE FROM messages; DELETE FROM outbox;')
  }
}

let shared: Cache | null = null

/** App-wide cache on the device's SQLite database. */
export function getCache(): Cache {
  if (shared) return shared
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy: tests inject node:sqlite instead
  const SQLite = require('expo-sqlite') as typeof import('expo-sqlite')
  const db = SQLite.openDatabaseSync('pocketmind-cache.db')
  shared = new Cache({
    execAsync: (sql) => db.execAsync(sql),
    runAsync: (sql, params) => db.runAsync(sql, params),
    getAllAsync: <T,>(sql: string, params: (string | number | null)[]) => db.getAllAsync<T>(sql, params),
  })
  return shared
}
