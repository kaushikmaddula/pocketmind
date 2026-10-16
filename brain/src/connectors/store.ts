/** Connector rows: status/account in clear (for the list screen), credentials encrypted (crypto.ts). */
import type { ConnectorId } from '../../../shared/protocol'
import { BrainError, type Db, type Env, type SqlValue } from '../contracts'
import { decryptJson, encryptJson } from './crypto'

export const CONNECTOR_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS connectors (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    account TEXT,
    error TEXT,
    secret TEXT,
    meta TEXT NOT NULL DEFAULT '{}',
    connected_at INTEGER,
    updated_at INTEGER NOT NULL
  )`,
]

export interface ConnectorRow {
  id: ConnectorId
  status: 'connected' | 'error' | 'not_connected'
  account?: string
  error?: string
  secret?: string
  meta: Record<string, unknown>
  connectedAt?: number
  updatedAt: number
}

type Row = Record<string, SqlValue>

function toRow(r: Row): ConnectorRow {
  let meta: Record<string, unknown> = {}
  try {
    meta = JSON.parse(String(r.meta ?? '{}')) as Record<string, unknown>
  } catch {
    meta = {}
  }
  return {
    id: String(r.id) as ConnectorId,
    status: String(r.status) as ConnectorRow['status'],
    account: r.account == null ? undefined : String(r.account),
    error: r.error == null ? undefined : String(r.error),
    secret: r.secret == null ? undefined : String(r.secret),
    meta,
    connectedAt: r.connected_at == null ? undefined : Number(r.connected_at),
    updatedAt: Number(r.updated_at),
  }
}

export function getRow(db: Db, id: ConnectorId): ConnectorRow | undefined {
  const r = db.one<Row>(`SELECT * FROM connectors WHERE id = ?`, id)
  return r ? toRow(r) : undefined
}

export function allRows(db: Db): ConnectorRow[] {
  return db.all<Row>(`SELECT * FROM connectors`).map(toRow)
}

/** Sync check used by Tool.available (no decryption). */
export function isConnected(db: Db, id: ConnectorId): boolean {
  try {
    return db.one<{ status: string }>(`SELECT status FROM connectors WHERE id = ?`, id)?.status === 'connected'
  } catch {
    return false
  }
}

export function getMeta<T extends Record<string, unknown>>(db: Db, id: ConnectorId): T | undefined {
  return getRow(db, id)?.meta as T | undefined
}

export async function saveConnection(
  env: Env,
  db: Db,
  id: ConnectorId,
  data: { secret: unknown; account?: string; meta?: Record<string, unknown> },
  now: number,
): Promise<void> {
  const blob = await encryptJson(env.SECRETS_KEY, data.secret, id)
  db.run(
    `INSERT INTO connectors (id, status, account, error, secret, meta, connected_at, updated_at)
     VALUES (?, 'connected', ?, NULL, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET status = 'connected', account = excluded.account, error = NULL, secret = excluded.secret,
       meta = excluded.meta, connected_at = excluded.connected_at, updated_at = excluded.updated_at`,
    id,
    data.account ?? null,
    blob,
    JSON.stringify(data.meta ?? {}),
    now,
    now,
  )
}

/** Replaces the encrypted secret only (token refresh) without touching status/account. */
export async function updateSecret(env: Env, db: Db, id: ConnectorId, secret: unknown, now: number): Promise<void> {
  const blob = await encryptJson(env.SECRETS_KEY, secret, id)
  db.run(`UPDATE connectors SET secret = ?, updated_at = ? WHERE id = ?`, blob, now, id)
}

export function updateMeta(db: Db, id: ConnectorId, patch: Record<string, unknown>, now: number): void {
  const row = getRow(db, id)
  if (!row) return
  db.run(`UPDATE connectors SET meta = ?, updated_at = ? WHERE id = ?`, JSON.stringify({ ...row.meta, ...patch }), now, id)
}

export function markError(db: Db, id: ConnectorId, error: string, now: number): void {
  db.run(`UPDATE connectors SET status = 'error', error = ?, updated_at = ? WHERE id = ?`, error.slice(0, 500), now, id)
}

export function removeConnection(db: Db, id: ConnectorId): boolean {
  return db.run(`DELETE FROM connectors WHERE id = ?`, id).rowsWritten > 0
}

export async function getSecret<T>(env: Env, db: Db, id: ConnectorId): Promise<T> {
  const row = getRow(db, id)
  if (!row?.secret || row.status === 'not_connected') {
    throw new BrainError('tool_error', `${id} is not connected. Connect it in Settings → Connectors.`)
  }
  return decryptJson<T>(env.SECRETS_KEY, row.secret, id)
}
