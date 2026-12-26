/**
 * Typed memories in the Brain's SQLite, each with a bge-m3 embedding (normalised Float32 BLOB) for retrieval by meaning.
 * Single owner: a few thousand rows at most, so similarity is computed in JS over all rows.
 */
import type { Id, Memory, MemoryKind } from '../../../../shared/protocol'
import type { Db, SqlValue } from '../../contracts'
import { newId } from '../../core/api'
import { normalizeText, textKey } from '../text'

export const MEMORY_KINDS: readonly MemoryKind[] = ['fact', 'preference', 'person', 'project', 'goal', 'instruction', 'event']

export const MEMORY_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS harness_memories (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'fact',
    pinned INTEGER NOT NULL DEFAULT 0,
    key TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'auto',
    source_conversation_id TEXT,
    embedding BLOB,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_used_at INTEGER,
    use_count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS harness_memories_key ON harness_memories(key)`,
  `CREATE INDEX IF NOT EXISTS harness_memories_updated ON harness_memories(updated_at)`,
]

// Append after the original memory and feedback migrations to preserve existing migration IDs.
export const PROJECT_MEMORY_MIGRATIONS = [
  'ALTER TABLE harness_memories ADD COLUMN project_id TEXT',
  'CREATE INDEX IF NOT EXISTS harness_memories_scope ON harness_memories(project_id, key)',
]

/** auto = learned from chat · manual = added by the owner or the remember tool · import = from the v1 web backup */
export type MemorySource = 'auto' | 'manual' | 'import' | 'curator'

export interface StoredMemory extends Memory {
  source: MemorySource
  embedding?: Float32Array
}

interface Row {
  [k: string]: SqlValue
  id: string
  text: string
  kind: string
  pinned: number
  source: string
  project_id: string | null
  source_conversation_id: string | null
  embedding: ArrayBuffer | null
  created_at: number
  updated_at: number
  last_used_at: number | null
  use_count: number
}

export function isMemoryKind(v: unknown): v is MemoryKind {
  return typeof v === 'string' && (MEMORY_KINDS as readonly string[]).includes(v)
}

/** Guesses a kind for memories added without one (owner's quick add, v1 import). */
export function guessKind(text: string): MemoryKind {
  const t = text.trim().toLowerCase()
  if (/^(always|never|don'?t|do not|please|when (you|answering)|answer|reply|use|avoid|keep)\b/.test(t)) return 'instruction'
  if (/\b(prefers?|likes?|loves?|hates?|dislikes?|favou?rite|enjoys?|can't stand)\b/.test(t)) return 'preference'
  if (/\b(wants? to|plans? to|goal|aims? to|trying to|saving for|target)\b/.test(t)) return 'goal'
  if (/\b(is building|building|working on|project|app|repo|launch(ed|ing)?)\b/.test(t)) return 'project'
  if (/\b(wife|husband|partner|mother|father|mom|dad|brother|sister|son|daughter|friend|boss|colleague|cofounder|co-founder)\b/.test(t)) return 'person'
  if (/\b(on|by|from|until)\s+(\d{1,2}\s\w+|\w+\s\d{1,2}|\d{4}-\d{2}-\d{2})\b/.test(t)) return 'event'
  return 'fact'
}

export function toVector(blob: SqlValue | Uint8Array | undefined): Float32Array | undefined {
  if (!blob || typeof blob === 'string' || typeof blob === 'number') return undefined
  if (blob instanceof ArrayBuffer) return blob.byteLength >= 4 ? new Float32Array(blob.slice(0)) : undefined
  if (ArrayBuffer.isView(blob)) {
    const bytes = blob as Uint8Array
    if (bytes.byteLength < 4) return undefined
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  }
  return undefined
}

export function toBlob(vec: Float32Array | undefined): ArrayBuffer | null {
  if (!vec?.length) return null
  return vec.buffer.slice(vec.byteOffset, vec.byteOffset + vec.byteLength) as ArrayBuffer
}

/** Unit-length copy, so similarity is a plain dot product. */
export function normalizeVector(vec: Float32Array): Float32Array {
  let sum = 0
  for (const x of vec) sum += x * x
  const norm = Math.sqrt(sum)
  if (!norm) return vec
  const out = new Float32Array(vec.length)
  for (let i = 0; i < vec.length; i++) out[i] = vec[i]! / norm
  return out
}

/** Cosine similarity of two unit vectors (0 when either is missing or sizes differ). */
export function similarity(a: Float32Array | undefined, b: Float32Array | undefined): number {
  if (!a || !b || a.length !== b.length) return 0
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i]! * b[i]!
  return dot
}

function fromRow(r: Row, withEmbedding: boolean): StoredMemory {
  const m: StoredMemory = {
    id: r.id,
    text: r.text,
    kind: isMemoryKind(r.kind) ? r.kind : 'fact',
    source: (r.source as MemorySource) ?? 'auto',
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    useCount: Number(r.use_count ?? 0),
  }
  if (r.project_id) m.projectId = r.project_id
  if (r.pinned) m.pinned = true
  if (r.source_conversation_id) m.sourceConversationId = r.source_conversation_id
  if (r.last_used_at) m.lastUsedAt = Number(r.last_used_at)
  if (withEmbedding) {
    const vec = toVector(r.embedding)
    if (vec) m.embedding = vec
  }
  return m
}

/** Strips internal fields for the API. */
export function publicMemory(m: StoredMemory | Memory): Memory {
  const { id, text, kind, pinned, sourceConversationId, createdAt, updatedAt, lastUsedAt, useCount } = m
  const out: Memory = { id, text, kind, createdAt, updatedAt }
  if (m.projectId) out.projectId = m.projectId
  if (pinned) out.pinned = true
  if (sourceConversationId) out.sourceConversationId = sourceConversationId
  if (lastUsedAt) out.lastUsedAt = lastUsedAt
  if (useCount) out.useCount = useCount
  return out
}

/** Pinned first, then most recently updated. */
export function listMemories(db: Db, opts: { withEmbeddings?: boolean; kind?: MemoryKind; projectId?: Id | null } = {}): StoredMemory[] {
  const cols = opts.withEmbeddings ? '*' : 'id, text, kind, pinned, source, project_id, source_conversation_id, created_at, updated_at, last_used_at, use_count'
  // Undefined is the owner management view. Agent paths always pass a project ID or null for personal memory.
  const filters: string[] = []
  const params: SqlValue[] = []
  if (opts.kind) { filters.push('kind = ?'); params.push(opts.kind) }
  if (opts.projectId !== undefined) { filters.push('project_id IS ?'); params.push(opts.projectId) }
  const where = filters.length ? 'WHERE ' + filters.join(' AND ') : ''
  const rows = db.all<Row>(`SELECT ${cols} FROM harness_memories ${where} ORDER BY pinned DESC, updated_at DESC`, ...params)
  return rows.map((r) => fromRow(r, !!opts.withEmbeddings))
}

export function countMemories(db: Db): number {
  return Number(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM harness_memories')?.n ?? 0)
}

export function getMemory(db: Db, id: Id, withEmbedding = false): StoredMemory | undefined {
  const r = db.one<Row>('SELECT * FROM harness_memories WHERE id = ?', id)
  return r ? fromRow(r, withEmbedding) : undefined
}

export function findByKey(db: Db, text: string, projectId?: Id): StoredMemory | undefined {
  const r = db.one<Row>('SELECT * FROM harness_memories WHERE key = ? AND project_id IS ? LIMIT 1', textKey(text), projectId ?? null)
  return r ? fromRow(r, false) : undefined
}

export interface NewMemory {
  text: string
  kind: MemoryKind
  pinned?: boolean
  source: MemorySource
  sourceConversationId?: Id
  projectId?: Id
  embedding?: Float32Array
  createdAt?: number
  updatedAt?: number
}

export function insertMemory(db: Db, m: NewMemory, now: number): StoredMemory {
  const text = normalizeText(m.text)
  const id = newId()
  const createdAt = m.createdAt ?? now
  const updatedAt = m.updatedAt ?? createdAt
  const embedding = m.embedding?.length ? normalizeVector(m.embedding) : undefined
  db.run(
    `INSERT INTO harness_memories (id, text, kind, pinned, key, source, project_id, source_conversation_id, embedding, created_at, updated_at, use_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    id,
    text,
    m.kind,
    m.pinned ? 1 : 0,
    textKey(text),
    m.source,
    m.projectId ?? null,
    m.sourceConversationId ?? null,
    toBlob(embedding),
    createdAt,
    updatedAt,
  )
  const out: StoredMemory = { id, text, kind: m.kind, source: m.source, createdAt, updatedAt, useCount: 0 }
  if (m.projectId) out.projectId = m.projectId
  if (m.pinned) out.pinned = true
  if (m.sourceConversationId) out.sourceConversationId = m.sourceConversationId
  if (embedding) out.embedding = embedding
  return out
}

export interface MemoryPatch {
  text?: string
  kind?: MemoryKind
  pinned?: boolean
  /** pass with text changes; `null` clears a stale embedding (re-embedded later by the curator) */
  embedding?: Float32Array | null
}

export function updateMemory(db: Db, id: Id, patch: MemoryPatch, now: number): StoredMemory | undefined {
  const current = getMemory(db, id)
  if (!current) return undefined
  const sets: string[] = []
  const params: SqlValue[] = []
  if (patch.text !== undefined) {
    const text = normalizeText(patch.text)
    sets.push('text = ?', 'key = ?')
    params.push(text, textKey(text))
  }
  if (patch.kind !== undefined) {
    sets.push('kind = ?')
    params.push(patch.kind)
  }
  if (patch.pinned !== undefined) {
    sets.push('pinned = ?')
    params.push(patch.pinned ? 1 : 0)
  }
  if (patch.embedding !== undefined) {
    sets.push('embedding = ?')
    params.push(patch.embedding ? toBlob(normalizeVector(patch.embedding)) : null)
  }
  if (!sets.length) return current
  sets.push('updated_at = ?')
  params.push(now)
  db.run(`UPDATE harness_memories SET ${sets.join(', ')} WHERE id = ?`, ...params, id)
  return getMemory(db, id)
}

export function deleteMemory(db: Db, id: Id): boolean {
  return db.run('DELETE FROM harness_memories WHERE id = ?', id).rowsWritten > 0
}

export function clearMemories(db: Db): number {
  return db.run('DELETE FROM harness_memories').rowsWritten
}

/** Records that these memories went into a prompt (feeds the use-count boost and the "last used" shown in the app). */
export function markUsed(db: Db, ids: readonly Id[], now: number): void {
  for (const id of ids) db.run('UPDATE harness_memories SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?', now, id)
}

export function setEmbedding(db: Db, id: Id, vec: Float32Array): void {
  db.run('UPDATE harness_memories SET embedding = ? WHERE id = ?', toBlob(normalizeVector(vec)), id)
}

export function missingEmbeddings(db: Db, limit = 100): { id: Id; text: string }[] {
  return db.all<{ id: string; text: string }>('SELECT id, text FROM harness_memories WHERE embedding IS NULL LIMIT ?', limit)
}
