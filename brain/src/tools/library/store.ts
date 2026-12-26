/**
 * Library storage: items (one per saved link/file/note) and their chunks (text + bge-m3 embedding + FTS5 row).
 * Chunks don't overlap, so the full document can be rebuilt from them. Search is brute-force cosine over the
 * owner's chunks fused with FTS5 BM25 — fine for a personal library of a few thousand chunks.
 */
import type { LibraryCreate, LibraryItem } from '../../../../shared/protocol'
import type { Db } from '../../contracts'
import { rrf } from '../util/rank'
import { blobToVec, cosine, tokenize, vecToBlob } from '../util/text'

export const LIBRARY_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS tools_library_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    source TEXT,
    project_id TEXT,
    status TEXT NOT NULL,
    error TEXT,
    summary TEXT,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    size INTEGER NOT NULL DEFAULT 0,
    attachment_id TEXT,
    request TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tools_library_items_project ON tools_library_items (project_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS tools_library_chunks (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    text TEXT NOT NULL,
    page INTEGER,
    start_sec REAL,
    embedding BLOB
  )`,
  `CREATE INDEX IF NOT EXISTS tools_library_chunks_item ON tools_library_chunks (item_id, idx)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS tools_library_fts USING fts5(text, chunk_id UNINDEXED, item_id UNINDEXED, tokenize = 'unicode61 remove_diacritics 2')`,
]

export interface ItemRow {
  id: string
  title: string
  kind: LibraryItem['kind']
  source: string | null
  project_id: string | null
  status: LibraryItem['status']
  error: string | null
  summary: string | null
  chunk_count: number
  size: number
  attachment_id: string | null
  request: string | null
  attempts: number
  created_at: number
  updated_at: number
}

export function toItem(r: ItemRow): LibraryItem {
  return {
    id: r.id,
    title: r.title,
    kind: r.kind,
    source: r.source ?? undefined,
    projectId: r.project_id ?? undefined,
    status: r.status,
    error: r.error ?? undefined,
    summary: r.summary ?? undefined,
    chunkCount: r.chunk_count,
    size: r.size,
    createdAt: r.created_at,
  }
}

export function getItemRow(db: Db, id: string): ItemRow | undefined {
  return db.one<ItemRow>('SELECT * FROM tools_library_items WHERE id = ?', id)
}

export function listItems(db: Db, projectId?: string | null): LibraryItem[] {
  const rows = projectId !== undefined
    ? db.all<ItemRow>('SELECT * FROM tools_library_items WHERE project_id IS ? ORDER BY created_at DESC', projectId)
    : db.all<ItemRow>('SELECT * FROM tools_library_items ORDER BY created_at DESC')
  return rows.map(toItem)
}

export function insertItem(
  db: Db,
  init: { id: string; title: string; kind: LibraryItem['kind']; source?: string; projectId?: string; attachmentId?: string; request: LibraryCreate; now: number },
): LibraryItem {
  db.run(
    `INSERT INTO tools_library_items (id, title, kind, source, project_id, status, chunk_count, size, attachment_id, request, attempts, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'processing', 0, 0, ?, ?, 0, ?, ?)`,
    init.id,
    init.title,
    init.kind,
    init.source ?? null,
    init.projectId ?? null,
    init.attachmentId ?? null,
    JSON.stringify(init.request),
    init.now,
    init.now,
  )
  return toItem(getItemRow(db, init.id) as ItemRow)
}

export function markError(db: Db, id: string, error: string, now = Date.now()): void {
  db.run(`UPDATE tools_library_items SET status = 'error', error = ?, updated_at = ? WHERE id = ?`, error.slice(0, 500), now, id)
}

export interface NewChunk {
  text: string
  page?: number
  startSec?: number
  embedding?: Float32Array
}

/** Replaces an item's chunks and marks it ready, atomically. */
export function storeChunks(
  db: Db,
  itemId: string,
  chunks: NewChunk[],
  meta: { title: string; summary?: string; size: number; kind?: LibraryItem['kind']; now?: number },
): void {
  db.tx(() => {
    deleteChunks(db, itemId)
    chunks.forEach((c, idx) => {
      const chunkId = `${itemId}:${idx}`
      db.run(
        'INSERT INTO tools_library_chunks (id, item_id, idx, text, page, start_sec, embedding) VALUES (?, ?, ?, ?, ?, ?, ?)',
        chunkId,
        itemId,
        idx,
        c.text,
        c.page ?? null,
        c.startSec ?? null,
        c.embedding ? vecToBlob(c.embedding) : null,
      )
      db.run('INSERT INTO tools_library_fts (text, chunk_id, item_id) VALUES (?, ?, ?)', c.text, chunkId, itemId)
    })
    db.run(
      `UPDATE tools_library_items SET status = 'ready', error = NULL, title = ?, summary = ?, chunk_count = ?, size = ?, kind = COALESCE(?, kind), updated_at = ? WHERE id = ?`,
      meta.title.slice(0, 300),
      meta.summary ?? null,
      chunks.length,
      meta.size,
      meta.kind ?? null,
      meta.now ?? Date.now(),
      itemId,
    )
  })
}

export function deleteChunks(db: Db, itemId: string): void {
  db.run('DELETE FROM tools_library_fts WHERE item_id = ?', itemId)
  db.run('DELETE FROM tools_library_chunks WHERE item_id = ?', itemId)
}

export function deleteItem(db: Db, id: string): boolean {
  return db.tx(() => {
    deleteChunks(db, id)
    return db.run('DELETE FROM tools_library_items WHERE id = ?', id).rowsWritten > 0
  })
}

export interface ChunkRow {
  id: string
  item_id: string
  idx: number
  text: string
  page: number | null
  start_sec: number | null
}

export function itemChunks(db: Db, itemId: string): ChunkRow[] {
  return db.all<ChunkRow>('SELECT id, item_id, idx, text, page, start_sec FROM tools_library_chunks WHERE item_id = ? ORDER BY idx', itemId)
}

/** FTS5 MATCH expression: each term quoted (so punctuation can't break the syntax), OR-ed. */
export function ftsQuery(q: string): string {
  const terms = [...new Set(tokenize(q))].slice(0, 12)
  return terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ')
}

/** bge-m3 cosine below this is unrelated text (measured: unrelated passages score ~0.3–0.42) */
export const SEMANTIC_FLOOR = 0.42

export interface Passage {
  chunk: ChunkRow
  item: ItemRow
  score: number
}

/** Hybrid search: semantic top-50 + keyword top-50, fused with reciprocal rank fusion. */
export function searchChunks(db: Db, queryVec: Float32Array | undefined, query: string, opts: { limit: number; projectId: string | null; itemId?: string }): Passage[] {
  // Item ids come from the model. They narrow the trusted run scope, never replace it.
  const scope = opts.itemId
    ? { sql: 'i.project_id IS ? AND i.id = ?', args: [opts.projectId, opts.itemId] }
    : { sql: 'i.project_id IS ?', args: [opts.projectId] }

  const semantic: string[] = []
  if (queryVec) {
    const rows = db.all<{ id: string; embedding: ArrayBuffer | null }>(
      `SELECT c.id, c.embedding FROM tools_library_chunks c JOIN tools_library_items i ON i.id = c.item_id
       WHERE i.status = 'ready' AND c.embedding IS NOT NULL AND ${scope.sql}`,
      ...scope.args,
    )
    semantic.push(
      ...rows
        .map((r) => ({ id: r.id, s: cosine(queryVec, blobToVec(r.embedding as ArrayBuffer)) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 50)
        .filter((r) => r.s > SEMANTIC_FLOOR)
        .map((r) => r.id),
    )
  }

  const keyword: string[] = []
  const match = ftsQuery(query)
  if (match) {
    try {
      keyword.push(
        ...db
          .all<{ chunk_id: string }>(
            `SELECT f.chunk_id FROM tools_library_fts f JOIN tools_library_items i ON i.id = f.item_id
             WHERE tools_library_fts MATCH ? AND i.status = 'ready' AND ${scope.sql} ORDER BY bm25(tools_library_fts) LIMIT 50`,
            match,
            ...scope.args,
          )
          .map((r) => r.chunk_id),
      )
    } catch {
      // malformed match expression → semantic only
    }
  }

  const fused = [...rrf([semantic, keyword]).entries()].sort((a, b) => b[1] - a[1]).slice(0, opts.limit)
  const items = new Map<string, ItemRow>()
  const out: Passage[] = []
  for (const [chunkId, score] of fused) {
    const chunk = db.one<ChunkRow>('SELECT id, item_id, idx, text, page, start_sec FROM tools_library_chunks WHERE id = ?', chunkId)
    if (!chunk) continue
    let item = items.get(chunk.item_id)
    if (!item) {
      item = getItemRow(db, chunk.item_id)
      if (!item) continue
      items.set(item.id, item)
    }
    out.push({ chunk, item, score })
  }
  return out
}

export function hasReadyItems(db: Db, projectId: string | null): boolean {
  try {
    return Boolean(db.one(`SELECT 1 AS x FROM tools_library_items WHERE status = 'ready' AND project_id IS ? LIMIT 1`, projectId))
  } catch {
    return false
  }
}
