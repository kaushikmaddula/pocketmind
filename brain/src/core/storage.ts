/**
 * Storage primitives over the Durable Object's SQLite: Db, namespaced Kv, Files (R2 when bound, otherwise chunked
 * SQLite blobs) and migrations. R2 isn't enabled on the owner's account yet, so the SQLite path is the live one.
 */
import type { Id } from '../../../shared/protocol'
import type { BrainModule, Db, Files, Kv, SqlValue } from '../contracts'
import { newId } from './ids'

export class SqlDb implements Db {
  constructor(private readonly storage: DurableObjectStorage) {}

  all<T = Record<string, SqlValue>>(sql: string, ...params: SqlValue[]): T[] {
    return this.storage.sql.exec(sql, ...params).toArray() as T[]
  }

  one<T = Record<string, SqlValue>>(sql: string, ...params: SqlValue[]): T | undefined {
    const cursor = this.storage.sql.exec(sql, ...params)
    const rows = cursor.toArray()
    return rows[0] as T | undefined
  }

  run(sql: string, ...params: SqlValue[]): { rowsWritten: number } {
    const cursor = this.storage.sql.exec(sql, ...params)
    cursor.toArray()
    return { rowsWritten: cursor.rowsWritten }
  }

  tx<T>(fn: () => T): T {
    return this.storage.transactionSync(fn)
  }
}

export class SqlKv implements Kv {
  constructor(
    private readonly db: Db,
    private readonly ns: string,
  ) {}

  get<T>(key: string): T | undefined {
    const row = this.db.one<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', this.ns, key)
    if (!row) return undefined
    try {
      return JSON.parse(row.value) as T
    } catch {
      return undefined
    }
  }

  put<T>(key: string, value: T): void {
    this.db.run(
      'INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      this.ns,
      key,
      JSON.stringify(value ?? null),
      Date.now(),
    )
  }

  delete(key: string): void {
    this.db.run('DELETE FROM kv WHERE ns = ? AND key = ?', this.ns, key)
  }
}

/** SQLite caps a single value at 2 MB; 1 MB chunks leave headroom. */
const CHUNK = 1024 * 1024
export const MAX_FILE_BYTES = 100 * 1024 * 1024

export class BrainFiles implements Files {
  constructor(
    private readonly db: Db,
    private readonly r2: R2Bucket | undefined,
  ) {}

  get backend(): 'r2' | 'sqlite' {
    return this.r2 ? 'r2' : 'sqlite'
  }

  async put(data: ArrayBuffer | ReadableStream, meta: { mime: string; name: string }): Promise<{ id: Id; size: number }> {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await new Response(data).arrayBuffer())
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('File too large')
    const id = newId()
    const now = Date.now()
    if (this.r2) {
      await this.r2.put(`files/${id}`, bytes, { httpMetadata: { contentType: meta.mime } })
      this.db.run(
        'INSERT INTO files (id, mime, name, size, backend, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        meta.mime,
        meta.name,
        bytes.byteLength,
        'r2',
        now,
      )
      return { id, size: bytes.byteLength }
    }
    this.db.tx(() => {
      this.db.run(
        'INSERT INTO files (id, mime, name, size, backend, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        meta.mime,
        meta.name,
        bytes.byteLength,
        'sqlite',
        now,
      )
      for (let i = 0, idx = 0; i < bytes.byteLength || idx === 0; i += CHUNK, idx++) {
        const part = bytes.slice(i, i + CHUNK)
        this.db.run('INSERT INTO file_chunks (file_id, idx, data) VALUES (?, ?, ?)', id, idx, part.buffer as ArrayBuffer)
      }
    })
    return { id, size: bytes.byteLength }
  }

  private meta(id: Id): { mime: string; name: string; size: number; backend: string } | undefined {
    return this.db.one<{ mime: string; name: string; size: number; backend: string }>(
      'SELECT mime, name, size, backend FROM files WHERE id = ?',
      id,
    )
  }

  async get(id: Id): Promise<{ body: ReadableStream; mime: string; name: string; size: number } | undefined> {
    const meta = this.meta(id)
    if (!meta) return undefined
    if (meta.backend === 'r2') {
      const obj = await this.r2?.get(`files/${id}`)
      if (!obj) return undefined
      return { body: obj.body, mime: meta.mime, name: meta.name, size: meta.size }
    }
    const db = this.db
    let idx = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const row = db.one<{ data: ArrayBuffer }>('SELECT data FROM file_chunks WHERE file_id = ? AND idx = ?', id, idx++)
        if (!row) return controller.close()
        controller.enqueue(new Uint8Array(row.data))
      },
    })
    return { body, mime: meta.mime, name: meta.name, size: meta.size }
  }

  async getBytes(id: Id): Promise<ArrayBuffer | undefined> {
    const meta = this.meta(id)
    if (!meta) return undefined
    if (meta.backend === 'r2') {
      const obj = await this.r2?.get(`files/${id}`)
      return obj ? await obj.arrayBuffer() : undefined
    }
    const out = new Uint8Array(meta.size)
    let offset = 0
    for (const row of this.db.all<{ data: ArrayBuffer }>('SELECT data FROM file_chunks WHERE file_id = ? ORDER BY idx', id)) {
      out.set(new Uint8Array(row.data), offset)
      offset += row.data.byteLength
    }
    return out.buffer
  }

  async delete(id: Id): Promise<void> {
    const meta = this.meta(id)
    if (!meta) return
    if (meta.backend === 'r2') await this.r2?.delete(`files/${id}`)
    this.db.tx(() => {
      this.db.run('DELETE FROM file_chunks WHERE file_id = ?', id)
      this.db.run('DELETE FROM files WHERE id = ?', id)
    })
  }
}

/** djb2 — only used to notice that a migration's text changed. */
function hash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/**
 * Runs each migration once per distinct text. Module migrations are meant to be idempotent, but tracking them also
 * makes non-idempotent ones (ALTER TABLE ADD COLUMN) safe, and an edited migration runs again.
 */
export function runMigrations(db: Db, groups: { name: string; migrations: string[] }[]): string[] {
  db.run('CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)')
  const applied: string[] = []
  for (const group of groups) {
    group.migrations.forEach((sql, i) => {
      const id = `${group.name}:${i}:${hash(sql)}`
      if (db.one('SELECT id FROM _migrations WHERE id = ?', id)) return
      try {
        db.run(sql)
      } catch (err) {
        throw new Error(`Migration ${group.name}#${i} failed: ${err instanceof Error ? err.message : String(err)}`)
      }
      db.run('INSERT INTO _migrations (id, applied_at) VALUES (?, ?)', id, Date.now())
      applied.push(id)
    })
  }
  return applied
}

export function moduleMigrationGroups(modules: BrainModule[]): { name: string; migrations: string[] }[] {
  return modules.map((m) => ({ name: m.name, migrations: m.migrations }))
}
