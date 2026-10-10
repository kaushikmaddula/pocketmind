import { db } from './db'
import { getSettings } from './settings'
import { APP_VERSION } from './version'
import {
  PROVIDER_IDS,
  type ApiKeys,
  type Assistant,
  type Attachment,
  type Conversation,
  type GeneratedImage,
  type Memory,
  type Message,
  type SavedPrompt,
  type Settings,
} from './types'

const APP = 'pocketmind'
const VERSION = 1

type Serialized<T extends { blob: Blob }> = Omit<T, 'blob'> & { blob: string }

type BackupMessage = Omit<Message, 'attachments' | 'images'> & {
  attachments?: Serialized<Attachment>[]
  images?: Serialized<GeneratedImage>[]
}

export interface BackupFile {
  app: typeof APP
  version: typeof VERSION
  exportedAt: string
  settings: Partial<Settings>
  conversations: Conversation[]
  messages: BackupMessage[]
  memories: Memory[]
  /** user-made assistants only (built-ins ship with the app); absent in older backups */
  assistants?: Assistant[]
  prompts?: SavedPrompt[]
}

export interface ImportResult {
  conversations: number
  messages: number
  memories: number
  assistants: number
  prompts: number
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackupError'
  }
}

/** "pocketmind-backup-2026-10-09.json" (local date) */
export function backupFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `pocketmind-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`
}

export async function exportBackup({ includeKeys }: { includeKeys: boolean }): Promise<Blob> {
  const [settings, conversations, messages, memories, assistants, prompts] = await db.transaction(
    'r',
    [db.settings, db.conversations, db.messages, db.memories, db.assistants, db.prompts],
    async () =>
      [
        await getSettings(),
        await db.conversations.toArray(),
        await db.messages.toArray(),
        await db.memories.toArray(),
        await db.assistants.toArray(),
        await db.prompts.toArray(),
      ] as const,
  )
  // The PIN lock is device-local: restoring it elsewhere could lock someone out.
  // The cloud-sync config holds the recovery code, which must never land in a plain backup file.
  const { keys, lock: _lock, sync: _sync, ...rest } = settings
  const file: BackupFile = {
    app: APP,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    settings: includeKeys ? { ...rest, keys } : rest,
    conversations,
    messages: await Promise.all(messages.map(serializeMessage)),
    memories,
    assistants: assistants.filter((a) => !a.builtIn),
    prompts,
  }
  return new Blob([JSON.stringify(file)], { type: 'application/json' })
}

export async function importBackup(file: Blob): Promise<ImportResult> {
  let raw: unknown
  try {
    raw = JSON.parse(await file.text())
  } catch {
    throw new BackupError('This file isn’t valid JSON.')
  }
  if (!isRecord(raw) || raw.app !== APP) throw new BackupError('This isn’t a PocketMind backup.')
  if (typeof raw.version !== 'number' || raw.version > VERSION) {
    throw new BackupError('This backup was made by a newer version of PocketMind.')
  }

  const conversations = asArray(raw.conversations).filter(isConversation)
  const memories = asArray(raw.memories).filter(isMemory)
  const messages = asArray(raw.messages).filter(isBackupMessage).map(deserializeMessage)
  const assistants = asArray(raw.assistants).filter(isAssistant).filter((a) => !a.builtIn)
  const prompts = asArray(raw.prompts).filter(isSavedPrompt)
  const importedSettings = isRecord(raw.settings) ? (raw.settings as Partial<Settings>) : {}

  await db.transaction('rw', [db.conversations, db.messages, db.memories, db.assistants, db.prompts, db.settings], async () => {
    await db.conversations.bulkPut(conversations)
    await db.messages.bulkPut(messages)
    await db.memories.bulkPut(memories)
    await db.assistants.bulkPut(assistants)
    await db.prompts.bulkPut(prompts)
    const current = await getSettings()
    await db.settings.put({ ...mergeSettings(current, importedSettings), id: 'settings' })
  })

  return {
    conversations: conversations.length,
    messages: messages.length,
    memories: memories.length,
    assistants: assistants.length,
    prompts: prompts.length,
  }
}

/** Existing values win; the backup only fills gaps. Favorites and recents are unioned. The app lock is never imported. */
export function mergeSettings(current: Settings, incoming: Partial<Settings>): Settings {
  const keys: ApiKeys = { ...current.keys }
  if (isRecord(incoming.keys)) {
    for (const p of PROVIDER_IDS) {
      const k = (incoming.keys as Record<string, unknown>)[p]
      if (!keys[p] && typeof k === 'string' && k.trim()) keys[p] = k.trim()
    }
  }
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  return {
    ...current,
    keys,
    defaultModelKey: current.defaultModelKey ?? str(incoming.defaultModelKey),
    helperModelKey: current.helperModelKey ?? str(incoming.helperModelKey),
    favoriteModelKeys: [...new Set([...current.favoriteModelKeys, ...strings(incoming.favoriteModelKeys)])],
    recentModelKeys: [...new Set([...current.recentModelKeys, ...strings(incoming.recentModelKeys)])].slice(0, 8),
  }
}

async function serializeMessage(m: Message): Promise<BackupMessage> {
  const { attachments, images, ...rest } = m
  const out: BackupMessage = { ...rest }
  if (attachments) out.attachments = await Promise.all(attachments.map(async (a) => ({ ...a, blob: await blobToDataUrl(a.blob) })))
  if (images) out.images = await Promise.all(images.map(async (i) => ({ ...i, blob: await blobToDataUrl(i.blob) })))
  return out
}

function deserializeMessage(m: BackupMessage): Message {
  const { attachments, images, ...rest } = m
  const out: Message = { ...rest, status: rest.status === 'streaming' ? 'stopped' : rest.status }
  if (attachments) out.attachments = attachments.filter((a) => typeof a.blob === 'string').map((a) => ({ ...a, blob: dataUrlToBlob(a.blob, a.mimeType) }))
  if (images) out.images = images.filter((i) => typeof i.blob === 'string').map((i) => ({ ...i, blob: dataUrlToBlob(i.blob, i.mimeType) }))
  return out
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`
}

/** Decodes manually: fetch(dataUrl) would be blocked by the CSP's connect-src. */
export function dataUrlToBlob(dataUrl: string, fallbackType = 'application/octet-stream'): Blob {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl)
  if (!match) return new Blob([], { type: fallbackType })
  const [, mime, isBase64, data = ''] = match
  const type = mime || fallbackType
  if (!isBase64) return new Blob([decodeURIComponent(data)], { type })
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

function isConversation(v: unknown): v is Conversation {
  return isRecord(v) && typeof v.id === 'string' && typeof v.title === 'string' && typeof v.createdAt === 'number'
}

function isMemory(v: unknown): v is Memory {
  return isRecord(v) && typeof v.id === 'string' && typeof v.text === 'string'
}

function isAssistant(v: unknown): v is Assistant {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    typeof v.emoji === 'string' &&
    typeof v.instructions === 'string' &&
    typeof v.memoryEnabled === 'boolean' &&
    typeof v.createdAt === 'number' &&
    typeof v.updatedAt === 'number'
  )
}

function isSavedPrompt(v: unknown): v is SavedPrompt {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.text === 'string' &&
    typeof v.createdAt === 'number' &&
    typeof v.updatedAt === 'number'
  )
}

function isBackupMessage(v: unknown): v is BackupMessage {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.conversationId === 'string' &&
    (v.role === 'user' || v.role === 'assistant') &&
    typeof v.content === 'string' &&
    typeof v.createdAt === 'number'
  )
}

// ---------------------------------------------------------------------------
// Versioned whole-database serializer (lane 5).
// The canonical export/import surface for backups AND the future cloud-sync
// lane: exportDb() output is the payload the cloud-sync lane will encrypt and
// sync. Keep this module pure (no UI imports). The legacy BackupFile /
// exportBackup / importBackup flows above are the existing user-facing flows;
// they stay as-is.
// ---------------------------------------------------------------------------

/** Backup payload format version. Bump ONLY when the Dexie schema changes incompatibly. */
export const CURRENT_SCHEMA_VERSION = 1

export interface BackupPayload {
  app: typeof APP
  appVersion: string
  schemaVersion: number
  exportedAt: string
  /** Every Dexie table, enumerated at runtime so new tables can't go stale. */
  tables: Record<string, unknown[]>
}

export interface DbImportSummary {
  /** Rows restored, per table. */
  restored: Record<string, number>
  /** Backup tables skipped because they don't exist in the current schema. */
  skippedTables: string[]
  /** e.g. an appVersion mismatch note. */
  note?: string
}

/** Serialize the whole live database to a versioned payload. */
export async function exportDb(): Promise<BackupPayload> {
  const tables: Record<string, unknown[]> = {}
  await db.transaction('r', db.tables, async () => {
    for (const table of db.tables) {
      const rows = await table.toArray()
      // Message attachments/images hold Blobs, which JSON can't carry.
      tables[table.name] = table.name === 'messages' ? await Promise.all((rows as Message[]).map(serializeMessage)) : rows
    }
  })
  return {
    app: APP,
    appVersion: APP_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tables,
  }
}

/**
 * Restore an exportDb() payload, replacing ALL current data in one Dexie
 * transaction. Confirmation and reload are the caller's job. Backup tables
 * missing from the current schema are skipped, not an error.
 */
export async function importDb(payload: unknown): Promise<DbImportSummary> {
  const parsed = validateBackupPayload(payload)
  const skippedTables: string[] = []
  const restored: Record<string, number> = {}
  await db.transaction('rw', db.tables, async () => {
    for (const [name, rows] of Object.entries(parsed.tables)) {
      if (!db.tables.some((t) => t.name === name)) {
        skippedTables.push(name)
        continue
      }
      const table = db.table(name)
      await table.clear()
      const clean = name === 'messages' ? rows.filter(isBackupMessage).map(deserializeMessage) : rows
      if (clean.length) await table.bulkPut(clean)
      restored[name] = clean.length
    }
  })
  return {
    restored,
    skippedTables,
    note:
      parsed.appVersion !== APP_VERSION
        ? `Backup was made with PocketMind ${parsed.appVersion} — restored anyway.`
        : undefined,
  }
}

function validateBackupPayload(payload: unknown): BackupPayload {
  if (!isRecord(payload) || payload.app !== APP) throw new BackupError("This isn't a PocketMind backup.")
  const tables = payload.tables
  if (!isRecord(tables)) throw new BackupError("That file doesn't look like a PocketMind backup.")
  for (const rows of Object.values(tables)) {
    if (!Array.isArray(rows)) throw new BackupError("That file doesn't look like a PocketMind backup.")
  }
  if (typeof payload.schemaVersion === 'number' && payload.schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new BackupError('This backup was made by a newer version of PocketMind.')
  }
  return {
    app: APP,
    appVersion: typeof payload.appVersion === 'string' ? payload.appVersion : 'unknown',
    schemaVersion: typeof payload.schemaVersion === 'number' ? payload.schemaVersion : 0,
    exportedAt: typeof payload.exportedAt === 'string' ? payload.exportedAt : '',
    tables: tables as Record<string, unknown[]>,
  }
}
