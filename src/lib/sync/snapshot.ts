import { mergeSettings } from '@/lib/backup'
import { db } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import type { Assistant, Attachment, Conversation, GeneratedImage, Memory, Message, SavedPrompt, Settings } from '@/lib/types'
import { SnapshotDamagedError } from './parts'
import type { PendingAttachment } from './state'

export type MetaAttachment = Omit<Attachment, 'blob'>
export type MetaImage = Omit<GeneratedImage, 'blob'>
export type SnapshotMessage = Omit<Message, 'attachments' | 'images'> & { attachments?: MetaAttachment[]; images?: MetaImage[] }

export const SNAPSHOT_FORMAT = 1

/** The decrypted cloud snapshot. Binary payloads live in separate `att/<id>` objects listed in `att`. */
export interface SnapshotData {
  app: 'pocketmind'
  format: typeof SNAPSHOT_FORMAT
  conversations: Conversation[]
  messages: SnapshotMessage[]
  memories: Memory[]
  /** user-made only; built-ins ship with the app */
  assistants: Assistant[]
  prompts: SavedPrompt[]
  /** everything except the app lock, the sync config and the onboarding flag; API keys included */
  settings: Partial<Settings>
  /** attachment/image id → number of uploaded parts */
  att: Record<string, number>
}

export class SnapshotFormatError extends Error {
  constructor(message = 'This cloud backup was made by a newer version of PocketMind. Update the app and try again.') {
    super(message)
    this.name = 'SnapshotFormatError'
  }
}

export interface LocalBlob {
  id: string
  blob: Blob
}

export function syncedSettings(settings: Settings): Partial<Settings> {
  const { lock: _lock, sync: _sync, onboarded: _onboarded, ...rest } = settings
  return rest
}

/** Same data → same key order at every level, so equal settings always serialize (and hash) equal. */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeysDeep(v[k])]))
  }
  return value
}

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function stripBlob<T extends { blob: Blob }>(item: T): Omit<T, 'blob'> {
  const { blob: _blob, ...rest } = item
  return rest
}

/**
 * Reads everything that syncs. Messages lose their Blob payloads (returned separately in `blobs`);
 * attachments still waiting to download from the cloud keep their place via `pending`.
 */
export async function collectLocal(pending: Record<string, PendingAttachment> = {}): Promise<{
  data: Omit<SnapshotData, 'att'>
  blobs: LocalBlob[]
}> {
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
  const pendingByMessage = new Map<string, PendingAttachment[]>()
  for (const p of Object.values(pending)) {
    const list = pendingByMessage.get(p.messageId) ?? []
    list.push(p)
    pendingByMessage.set(p.messageId, list)
  }

  const blobs: LocalBlob[] = []
  const outMessages: SnapshotMessage[] = messages.sort(byId).map((m) => {
    const { attachments, images, ...rest } = m
    const out: SnapshotMessage = { ...rest }
    const waiting = pendingByMessage.get(m.id) ?? []
    const metaAtt = (attachments ?? []).map((a) => {
      blobs.push({ id: a.id, blob: a.blob })
      return stripBlob(a)
    })
    const metaImg = (images ?? []).map((i) => {
      blobs.push({ id: i.id, blob: i.blob })
      return stripBlob(i)
    })
    insertPending(metaAtt, waiting.filter((p) => p.kind === 'attachment'))
    insertPending(metaImg, waiting.filter((p) => p.kind === 'image'))
    if (attachments || metaAtt.length) out.attachments = metaAtt
    if (images || metaImg.length) out.images = metaImg
    return out
  })

  return {
    data: {
      app: 'pocketmind',
      format: SNAPSHOT_FORMAT,
      conversations: conversations.sort(byId),
      messages: outMessages,
      memories: memories.sort(byId),
      assistants: assistants.filter((a) => !a.builtIn).sort(byId),
      prompts: prompts.sort(byId),
      settings: syncedSettings(settings),
    },
    blobs,
  }
}

function insertPending<T extends { id: string }>(list: T[], waiting: PendingAttachment[]): void {
  for (const p of [...waiting].sort((a, b) => a.index - b.index)) {
    if (list.some((x) => x.id === p.meta.id)) continue
    list.splice(Math.min(p.index, list.length), 0, p.meta as unknown as T)
  }
}

/** Deterministic: same data → same string → same hash (so unchanged data never uploads). */
export function serializeSnapshot(data: SnapshotData): string {
  const att = Object.fromEntries(Object.keys(data.att).sort().map((k) => [k, data.att[k]]))
  const { settings, ...rest } = data
  // settings key order depends on write history; records come from IndexedDB in stored order
  return JSON.stringify({ ...rest, att, settings: sortKeysDeep(settings) })
}

// --- parsing -----------------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const hasStamp = (v: Record<string, unknown>) => typeof v.id === 'string' && typeof v.createdAt === 'number' && typeof v.updatedAt === 'number'

function isConversation(v: unknown): v is Conversation {
  return isRecord(v) && hasStamp(v) && typeof v.title === 'string' && typeof v.modelKey === 'string'
}
function isMemory(v: unknown): v is Memory {
  return isRecord(v) && hasStamp(v) && typeof v.text === 'string'
}
function isAssistant(v: unknown): v is Assistant {
  return isRecord(v) && hasStamp(v) && typeof v.name === 'string' && typeof v.emoji === 'string' && typeof v.instructions === 'string'
}
function isPrompt(v: unknown): v is SavedPrompt {
  return isRecord(v) && hasStamp(v) && typeof v.title === 'string' && typeof v.text === 'string'
}
function isMeta(v: unknown): v is { id: string; mimeType: string } {
  return isRecord(v) && typeof v.id === 'string' && typeof v.mimeType === 'string'
}
function isMessage(v: unknown): v is SnapshotMessage {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.conversationId === 'string' &&
    (v.role === 'user' || v.role === 'assistant') &&
    typeof v.content === 'string' &&
    typeof v.createdAt === 'number'
  )
}

export function parseSnapshot(json: string): SnapshotData {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new SnapshotDamagedError()
  }
  if (!isRecord(raw) || raw.app !== 'pocketmind') throw new SnapshotDamagedError()
  if (typeof raw.format !== 'number' || raw.format > SNAPSHOT_FORMAT) {
    throw new SnapshotFormatError()
  }
  const att: Record<string, number> = {}
  if (isRecord(raw.att)) {
    for (const [k, n] of Object.entries(raw.att)) if (typeof n === 'number' && n >= 1 && Number.isInteger(n)) att[k] = n
  }
  return {
    app: 'pocketmind',
    format: SNAPSHOT_FORMAT,
    conversations: arr(raw.conversations).filter(isConversation),
    messages: arr(raw.messages)
      .filter(isMessage)
      .map((m) => ({
        ...m,
        status: m.status === 'streaming' || !m.status ? 'stopped' : m.status,
        ...(m.attachments ? { attachments: arr(m.attachments).filter(isMeta) as MetaAttachment[] } : {}),
        ...(m.images ? { images: arr(m.images).filter(isMeta) as MetaImage[] } : {}),
      })),
    memories: arr(raw.memories).filter(isMemory),
    assistants: arr(raw.assistants).filter(isAssistant).filter((a) => !a.builtIn),
    prompts: arr(raw.prompts).filter(isPrompt),
    settings: isRecord(raw.settings) ? sanitizeSettings(raw.settings) : {},
    att,
  }
}

const THEMES = ['system', 'dark', 'light']
const ROUTING = ['fastest', 'balanced', 'cheapest']

/** Known fields are type-checked; the lock, sync config and onboarding flag are never taken from a snapshot. */
export function sanitizeSettings(raw: Record<string, unknown>): Partial<Settings> {
  const out: Record<string, unknown> = {}
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)
  for (const [k, v] of Object.entries(raw)) {
    switch (k) {
      case 'lock':
      case 'sync':
      case 'onboarded':
      case 'id':
        break
      case 'keys':
        if (isRecord(v)) {
          out.keys = Object.fromEntries(Object.entries(v).filter(([p, key]) => ['openrouter', 'openai', 'xai'].includes(p) && typeof key === 'string' && key.trim()))
        }
        break
      case 'favoriteModelKeys':
      case 'recentModelKeys':
        if (strings(v)) out[k] = strings(v)
        break
      case 'defaultModelKey':
      case 'helperModelKey':
        if (typeof v === 'string' && v) out[k] = v
        break
      case 'theme':
        if (THEMES.includes(v as string)) out.theme = v
        break
      case 'routing':
        if (ROUTING.includes(v as string)) out.routing = v
        break
      case 'memoryEnabled':
      case 'autoMemory':
      case 'autoCompact':
        if (typeof v === 'boolean') out[k] = v
        break
      default:
        // fields added by newer versions pass through untouched
        if (v !== undefined) out[k] = v
    }
  }
  return out as Partial<Settings>
}

// --- merging -----------------------------------------------------------------------------------

/** Remote records that are missing locally or strictly newer by `updatedAt`. */
export function newerRecords<T extends { id: string; updatedAt: number }>(local: Map<string, T>, remote: T[]): T[] {
  return remote.filter((r) => {
    const l = local.get(r.id)
    return !l || r.updatedAt > l.updatedAt
  })
}

/**
 * Messages: missing ones are added; existing ones are replaced only when their conversation came from
 * the remote copy. Local Blobs are kept by id; anything else listed in `att` is queued for download.
 */
export function planMessages(
  local: Map<string, Message>,
  remote: SnapshotMessage[],
  remoteWonConversations: Set<string>,
  att: Record<string, number>,
): { put: Message[]; pending: PendingAttachment[] } {
  const put: Message[] = []
  const pending: PendingAttachment[] = []
  for (const r of remote) {
    const l = local.get(r.id)
    if (l && (!remoteWonConversations.has(r.conversationId) || l.status === 'streaming')) continue
    const { attachments, images, ...rest } = r
    const out: Message = { ...rest }
    const localAtt = new Map((l?.attachments ?? []).map((a) => [a.id, a]))
    const localImg = new Map((l?.images ?? []).map((i) => [i.id, i]))
    if (attachments) {
      out.attachments = []
      attachments.forEach((meta, index) => {
        const have = localAtt.get(meta.id)
        if (have) out.attachments!.push({ ...meta, blob: have.blob } as Attachment)
        else if (att[meta.id]) pending.push({ messageId: r.id, kind: 'attachment', meta: meta as PendingAttachment['meta'], index, parts: att[meta.id]! })
      })
    }
    if (images) {
      out.images = []
      images.forEach((meta, index) => {
        const have = localImg.get(meta.id)
        if (have) out.images!.push({ ...meta, blob: have.blob })
        else if (att[meta.id]) pending.push({ messageId: r.id, kind: 'image', meta: meta as PendingAttachment['meta'], index, parts: att[meta.id]! })
      })
    }
    put.push(out)
  }
  return { put, pending }
}

export interface MergeResult {
  conversations: number
  messages: number
  memories: number
  assistants: number
  prompts: number
  pending: PendingAttachment[]
}

/**
 * Merges a snapshot into the local database in one transaction.
 * settings 'remote': the snapshot's preferences and keys win (fresh install, or local settings unchanged
 * since the last sync); 'fill': local values win and the snapshot only fills gaps.
 */
export async function applySnapshot(data: SnapshotData, opts: { settings: 'remote' | 'fill' }): Promise<MergeResult> {
  return db.transaction('rw', [db.conversations, db.messages, db.memories, db.assistants, db.prompts, db.settings], async () => {
    const mapOf = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]))
    const conversations = newerRecords(mapOf(await db.conversations.toArray()), data.conversations)
    const memories = newerRecords(mapOf(await db.memories.toArray()), data.memories)
    const assistants = newerRecords(mapOf(await db.assistants.toArray()), data.assistants)
    const prompts = newerRecords(mapOf(await db.prompts.toArray()), data.prompts)
    const localMessages = await db.messages.bulkGet(data.messages.map((m) => m.id))
    const localById = new Map<string, Message>()
    for (const m of localMessages) if (m) localById.set(m.id, m)
    const { put, pending } = planMessages(localById, data.messages, new Set(conversations.map((c) => c.id)), data.att)

    await db.conversations.bulkPut(conversations)
    await db.messages.bulkPut(put)
    await db.memories.bulkPut(memories)
    await db.assistants.bulkPut(assistants)
    await db.prompts.bulkPut(prompts)

    const current = await getSettings()
    const next: Settings =
      opts.settings === 'remote'
        ? { ...current, ...data.settings, keys: { ...current.keys, ...data.settings.keys }, lock: current.lock, sync: current.sync, onboarded: current.onboarded }
        : mergeSettings(current, data.settings)
    if (!next.lock) delete next.lock
    if (!next.sync) delete next.sync
    await db.settings.put({ ...next, id: 'settings' })

    return {
      conversations: conversations.length,
      messages: put.length,
      memories: memories.length,
      assistants: assistants.length,
      prompts: prompts.length,
      pending,
    }
  })
}

/** Puts a downloaded attachment back into its message at its original position. */
export async function attachDownloaded(p: PendingAttachment, blob: Blob): Promise<void> {
  await db.transaction('rw', db.messages, async () => {
    const m = await db.messages.get(p.messageId)
    if (!m) return
    if (p.kind === 'attachment') {
      const list = [...(m.attachments ?? [])]
      if (list.some((a) => a.id === p.meta.id)) return
      list.splice(Math.min(p.index, list.length), 0, { ...(p.meta as unknown as MetaAttachment), blob })
      await db.messages.put({ ...m, attachments: list })
    } else {
      const list = [...(m.images ?? [])]
      if (list.some((i) => i.id === p.meta.id)) return
      list.splice(Math.min(p.index, list.length), 0, { ...(p.meta as unknown as MetaImage), blob })
      await db.messages.put({ ...m, images: list })
    }
  })
}
