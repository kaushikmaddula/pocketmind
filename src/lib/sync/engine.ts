import { newId } from '@/lib/id'
import { getSettings, updateSettings } from '@/lib/settings'
import type { SyncSettings } from '@/lib/types'
import { APP_VERSION } from '@/lib/version'
import { deleteNamespace, getObject, putObject, registerId, SyncHttpError } from './api'
import { canPut, monthKey, nextAutoPushAt } from './budget'
import { generateRecoveryCode, normalizeRecoveryCode } from './code'
import { concatBytes, deriveIdentity, SyncCryptoError, syncIdFor, fromUtf8, gunzip, gzip, randomHex, seal, sha256Hex, unseal, utf8, type Bytes, type SyncIdentity } from './crypto'
import {
  attAad,
  attKeyFor,
  attNames,
  extraSlot,
  frameHead,
  headAad,
  PART_CAPACITY,
  parseHead,
  partAad,
  splitBytes,
  SnapshotDamagedError,
  splitSnapshot,
  type SnapshotHeader,
} from './parts'
import { applySnapshot, attachDownloaded, collectLocal, parseSnapshot, serializeSnapshot, sortKeysDeep, syncedSettings, type LocalBlob, type MergeResult, type SnapshotData } from './snapshot'
import { clearState, countPuts, currentPuts, loadState, publishState, saveState, type PendingAttachment, type SyncProgress, type SyncState } from './state'

/** A problem the person can act on; `message` is shown as-is. */
export class SyncUserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncUserError'
  }
}

// --- identity & state caches ------------------------------------------------------------------

let identityCache: { code: string; identity: Promise<SyncIdentity> } | undefined

/** PBKDF2 runs once per code per session. */
export function identityFor(code: string): Promise<SyncIdentity> {
  if (identityCache?.code !== code) {
    const identity = deriveIdentity(code)
    identity.catch(() => {
      if (identityCache?.identity === identity) identityCache = undefined
    })
    identityCache = { code, identity }
  }
  return identityCache.identity
}

let stateCache: SyncState | undefined

/** One live state object per sync id, so the scheduler and the engine never overwrite each other's writes. */
export function getState(syncId: string): SyncState {
  if (stateCache?.syncId !== syncId) stateCache = loadState(syncId)
  return stateCache
}

/** Sync ids whose cloud copy was looked at this session (a push always looks first). */
const checkedThisSession = new Set<string>()

export function resetEngineForTests(): void {
  identityCache = undefined
  stateCache = undefined
  checkedThisSession.clear()
  chain = Promise.resolve()
}

// --- mutual exclusion -------------------------------------------------------------------------

let chain: Promise<unknown> = Promise.resolve()

/** One sync operation at a time (per tab via the chain, across tabs via Web Locks where available). */
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(() => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    return locks?.request ? (locks.request('pocketmind-sync', () => fn()) as Promise<T>) : fn()
  })
  chain = run.catch(() => undefined)
  return run
}

// --- config ------------------------------------------------------------------------------------

async function activeConfig(): Promise<SyncSettings | undefined> {
  const { sync } = await getSettings()
  return sync?.enabled ? sync : undefined
}

async function settingsHash(): Promise<string> {
  return sha256Hex(JSON.stringify(sortKeysDeep(syncedSettings(await getSettings()))))
}

// --- objects -----------------------------------------------------------------------------------

async function uploadBlob(id: SyncIdentity, ref: LocalBlob, st: SyncState): Promise<'ok' | 'paused' | 'unreadable'> {
  const key = await attKeyFor(ref.id, sha256Hex)
  let raw: Bytes
  try {
    raw = new Uint8Array(await ref.blob.arrayBuffer())
  } catch {
    // a Blob the browser can no longer read must not block every other upload
    return 'unreadable'
  }
  const gz = await gzip(raw)
  const chunks = splitBytes(gz, PART_CAPACITY, PART_CAPACITY)
  if (!canPut(currentPuts(st), chunks.length)) return 'paused'
  const names = attNames(key, chunks.length)
  for (let i = 0; i < chunks.length; i++) {
    const envelope = await seal(id.encKey, chunks[i]!, attAad(id.syncId, names[i]!, i, chunks.length))
    await putObject(id, names[i]!, envelope)
    countPuts(st, 1)
    saveState(st)
  }
  st.att[ref.id] = chunks.length
  saveState(st)
  return 'ok'
}

async function downloadBlob(id: SyncIdentity, attId: string, parts: number, mimeType: string): Promise<Blob> {
  const names = attNames(await attKeyFor(attId, sha256Hex), parts)
  const chunks: Bytes[] = []
  for (let i = 0; i < names.length; i++) {
    const res = await getObject(id, names[i]!)
    if (res.status !== 'ok') throw new SyncHttpError('not_found', 404)
    chunks.push(await unseal(id.encKey, res.bytes, attAad(id.syncId, names[i]!, i, parts)))
  }
  return new Blob([await gunzip(concatBytes(chunks))], { type: mimeType })
}

interface RemoteHead {
  header: SnapshotHeader
  chunk0: Bytes
  etag?: string
}

async function readHead(id: SyncIdentity, ifNoneMatch?: string): Promise<RemoteHead | 'missing' | 'unchanged'> {
  const res = await getObject(id, 'snapshot.0', ifNoneMatch)
  if (res.status !== 'ok') return res.status
  const { header, chunk0 } = parseHead(await unseal(id.encKey, res.bytes, headAad(id.syncId)))
  return { header, chunk0, etag: res.etag }
}

async function readBody(id: SyncIdentity, head: RemoteHead): Promise<{ data: SnapshotData; json: string }> {
  const { header } = head
  const chunks: Bytes[] = [head.chunk0]
  for (let i = 1; i < header.parts; i++) {
    const slot = extraSlot(header.bank, i)
    const res = await getObject(id, `snapshot.${slot}`)
    if (res.status !== 'ok') throw new SnapshotDamagedError('The cloud backup is incomplete.')
    chunks.push(await unseal(id.encKey, res.bytes, partAad(id.syncId, slot, header.pushId, i, header.parts)))
  }
  let json: string
  try {
    json = fromUtf8(await gunzip(concatBytes(chunks)))
  } catch {
    throw new SnapshotDamagedError()
  }
  return { data: parseSnapshot(json), json }
}

/** Unreadable cloud data (as opposed to a network problem or a newer app version). */
function isDamage(e: unknown): boolean {
  return e instanceof SnapshotDamagedError || e instanceof SyncCryptoError
}

function adoptRemoteCounters(st: SyncState, header: SnapshotHeader, etag: string | undefined, now: number): void {
  st.etag0 = etag
  st.bank = header.bank
  if (header.month === monthKey(now) && header.puts > currentPuts(st, now)) {
    st.month = header.month
    st.puts = header.puts
  }
}

function rememberMerge(st: SyncState, data: SnapshotData, pending: PendingAttachment[]): void {
  for (const [k, n] of Object.entries(data.att)) st.att[k] ??= n
  for (const p of pending) st.pending[p.meta.id] = p
}

// --- pull --------------------------------------------------------------------------------------

export type CheckOutcome = 'empty' | 'unchanged' | 'own' | 'seen' | 'merged' | 'damaged'

async function checkRemoteInner(cfg: SyncSettings, id: SyncIdentity, st: SyncState): Promise<CheckOutcome> {
  const now = Date.now()
  let head: Awaited<ReturnType<typeof readHead>>
  try {
    head = await readHead(id, st.etag0)
  } catch (e) {
    if (e instanceof SyncHttpError && e.code === 'unknown_id') {
      // The namespace was deleted (turned off elsewhere) while this install still syncs: claim it again.
      await registerId(id)
      st.registeredAt = now
      head = 'missing'
    } else if (isDamage(e)) {
      head = 'missing'
    } else {
      throw e
    }
  }
  st.checkedAt = now
  checkedThisSession.add(id.syncId)
  if (head === 'missing' || head === 'unchanged') {
    if (head === 'missing') {
      // nothing (readable) up there: make sure the next push uploads even if nothing changed here
      st.etag0 = undefined
      st.lastHash = undefined
    }
    saveState(st)
    return head === 'missing' ? 'empty' : 'unchanged'
  }
  adoptRemoteCounters(st, head.header, head.etag, now)
  const { updatedAt, deviceId } = head.header
  // Our own upload: anything missing locally was deleted here on purpose, so never merge it back.
  if (deviceId === cfg.deviceId) {
    st.remoteAt = Math.max(st.remoteAt ?? 0, updatedAt)
    saveState(st)
    return 'own'
  }
  // Part 0 is last-writer-wins, so another install's snapshot up there was written after this device's last
  // successful push; its pushId (not clocks, which drift between devices) says whether it's merged already.
  if (st.mergedPushId === head.header.pushId) {
    saveState(st)
    return 'seen'
  }
  let body: Awaited<ReturnType<typeof readBody>>
  try {
    body = await readBody(id, head)
  } catch (e) {
    if (!isDamage(e)) throw e
    // Half-uploaded multi-part snapshot from another install: this device's next push replaces it.
    st.lastHash = undefined
    saveState(st)
    return 'damaged'
  }
  const { data, json } = body
  const policy = st.settingsBase && st.settingsBase === (await settingsHash()) ? 'remote' : 'fill'
  const result = await applySnapshot(data, { settings: policy })
  rememberMerge(st, data, result.pending)
  // If the merge leaves this device identical to the cloud copy, the next push is a no-op.
  st.lastHash = await sha256Hex(json)
  st.settingsBase = await settingsHash()
  st.remoteAt = updatedAt
  st.mergedPushId = head.header.pushId
  saveState(st)
  return 'merged'
}

/** Looks at the cloud copy (one conditional read) and merges it when another install uploaded something newer. */
export function checkRemote(): Promise<CheckOutcome | 'off'> {
  return exclusive(async () => {
    const cfg = await activeConfig()
    if (!cfg) return 'off'
    const id = await identityFor(cfg.code)
    return checkRemoteInner(cfg, id, getState(id.syncId))
  })
}

// --- push --------------------------------------------------------------------------------------

export type PushOutcome = 'pushed' | 'unchanged' | 'not-due' | 'paused' | 'off'

async function pushInner(cfg: SyncSettings, id: SyncIdentity, st: SyncState, manual: boolean): Promise<PushOutcome> {
  const now = Date.now()
  if (!canPut(currentPuts(st, now))) return 'paused'
  if (!manual && now < nextAutoPushAt(currentPuts(st, now), st.lastPushAt, now)) return 'not-due'
  if (!checkedThisSession.has(id.syncId)) await checkRemoteInner(cfg, id, st)

  const { data, blobs } = await collectLocal(st.pending)
  const referenced = new Set<string>()
  for (const m of data.messages) {
    for (const a of m.attachments ?? []) referenced.add(a.id)
    for (const i of m.images ?? []) referenced.add(i.id)
  }
  let attachmentsPaused = false
  const tried = new Set<string>()
  for (const ref of blobs) {
    if (st.att[ref.id] || tried.has(ref.id)) continue
    tried.add(ref.id)
    if ((await uploadBlob(id, ref, st)) === 'paused') {
      attachmentsPaused = true
      break
    }
  }
  const att: Record<string, number> = {}
  for (const k of referenced) if (st.att[k]) att[k] = st.att[k]!

  const json = serializeSnapshot({ ...data, att })
  const hash = await sha256Hex(json)
  if (hash === st.lastHash) return attachmentsPaused ? 'paused' : 'unchanged'

  const gz = await gzip(utf8(json))
  const chunks = splitSnapshot(gz)
  if (!canPut(currentPuts(st), chunks.length)) return 'paused'
  const bank: 0 | 1 = chunks.length > 1 ? (st.bank === 0 ? 1 : 0) : st.bank
  const pushId = randomHex(8)
  let size = 0
  // Extra parts first, part 0 last: until part 0 lands, the previous snapshot stays intact and readable.
  for (let i = 1; i < chunks.length; i++) {
    const slot = extraSlot(bank, i)
    const envelope = await seal(id.encKey, chunks[i]!, partAad(id.syncId, slot, pushId, i, chunks.length))
    await putObject(id, `snapshot.${slot}`, envelope)
    countPuts(st, 1)
    saveState(st)
    size += envelope.length
  }
  const header: SnapshotHeader = {
    v: 1,
    parts: chunks.length,
    updatedAt: now,
    deviceId: cfg.deviceId,
    pushId,
    bank,
    size: gz.length,
    month: monthKey(now),
    puts: currentPuts(st, now) + 1,
    appVersion: APP_VERSION,
  }
  const head = await seal(id.encKey, frameHead(header, chunks[0]!), headAad(id.syncId))
  const etag = await putObject(id, 'snapshot.0', head)
  countPuts(st, 1)
  Object.assign(st, {
    lastPushAt: now,
    lastHash: hash,
    lastSize: size + head.length,
    bank,
    etag0: etag,
    remoteAt: now,
    settingsBase: await sha256Hex(JSON.stringify(sortKeysDeep(data.settings))),
  } satisfies Partial<SyncState>)
  saveState(st)
  return attachmentsPaused ? 'paused' : 'pushed'
}

/** Uploads a snapshot if anything changed. Automatic runs respect the monthly write budget's spacing. */
export function pushSnapshot(opts: { manual?: boolean } = {}): Promise<PushOutcome> {
  return exclusive(async () => {
    const cfg = await activeConfig()
    if (!cfg) return 'off'
    const id = await identityFor(cfg.code)
    return pushInner(cfg, id, getState(id.syncId), !!opts.manual)
  })
}

/** "Sync now": always looks at the cloud first, then uploads if anything changed (budget permitting). */
export function syncNow(): Promise<PushOutcome> {
  return exclusive(async () => {
    const cfg = await activeConfig()
    if (!cfg) return 'off'
    const id = await identityFor(cfg.code)
    const st = getState(id.syncId)
    await checkRemoteInner(cfg, id, st)
    return pushInner(cfg, id, st, true)
  })
}

// --- attachments waiting to download ------------------------------------------------------------

export interface DownloadResult {
  done: number
  failed: number
}

async function downloadPendingInner(id: SyncIdentity, st: SyncState, onProgress?: (p: SyncProgress) => void): Promise<DownloadResult> {
  const byMessage = new Map<string, PendingAttachment[]>()
  for (const p of Object.values(st.pending)) byMessage.set(p.messageId, [...(byMessage.get(p.messageId) ?? []), p])
  const groups = [...byMessage.values()].map((g) => g.sort((a, b) => (a.kind === b.kind ? a.index - b.index : a.kind < b.kind ? -1 : 1)))
  const total = Object.keys(st.pending).length
  let done = 0
  let failed = 0
  const report = () => onProgress?.({ label: 'Downloading attachments', done: done + failed, total })
  if (total) report()

  const worker = async () => {
    for (;;) {
      const group = groups.shift()
      if (!group) return
      for (const p of group) {
        try {
          const blob = await downloadBlob(id, p.meta.id, p.parts, p.meta.mimeType)
          await attachDownloaded(p, blob)
          delete st.pending[p.meta.id]
          done++
        } catch (e) {
          if (e instanceof SyncHttpError && e.code === 'not_found') {
            // gone from the cloud: stop referencing it
            delete st.pending[p.meta.id]
            delete st.att[p.meta.id]
          }
          failed++
        }
        saveState(st)
        report()
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return { done, failed }
}

/** Fetches attachments that are in the cloud but not on this device yet (after a restore or merge). */
export function downloadPending(onProgress?: (p: SyncProgress) => void): Promise<DownloadResult> {
  return exclusive(async () => {
    const cfg = await activeConfig()
    if (!cfg) return { done: 0, failed: 0 }
    const id = await identityFor(cfg.code)
    return downloadPendingInner(id, getState(id.syncId), onProgress)
  })
}

/** Publishes the stored status for `code` (Settings opens before the background runtime may have). */
export async function refreshStatus(code: string): Promise<void> {
  publishState(getState(await syncIdFor(code)))
}

export function hasPendingDownloads(syncId: string): boolean {
  return Object.keys(getState(syncId).pending).length > 0
}

// --- turning on/off ----------------------------------------------------------------------------

/** Generates a recovery code (or reuses the one kept from turning off), claims its cloud namespace, enables sync. */
export function turnOn(): Promise<{ code: string; reused: boolean }> {
  return exclusive(async () => {
    const prev = (await getSettings()).sync
    const code = prev?.code ?? generateRecoveryCode()
    const id = await identityFor(code)
    await registerId(id)
    const st = getState(id.syncId)
    st.dirty = true
    st.registeredAt = Date.now()
    saveState(st)
    await updateSettings({ sync: { enabled: true, code, deviceId: prev?.deviceId ?? newId(), since: Date.now() } })
    void navigator.storage?.persist?.().catch(() => false)
    return { code, reused: !!prev?.code }
  })
}

/** Stops syncing. Keeping the cloud copy also keeps the code, so turning on again resumes the same backup. */
export function turnOff(opts: { deleteCloud: boolean }): Promise<void> {
  return exclusive(async () => {
    const cfg = (await getSettings()).sync
    if (!cfg) return
    if (opts.deleteCloud) {
      await deleteNamespace(await identityFor(cfg.code))
      clearState()
      stateCache = undefined
      checkedThisSession.clear()
      await updateSettings({ sync: undefined })
    } else {
      await updateSettings({ sync: { ...cfg, enabled: false } })
    }
  })
}

// --- restore -----------------------------------------------------------------------------------

export interface RestoreResult extends Omit<MergeResult, 'pending'> {
  attachments: number
  failedAttachments: number
}

/**
 * Downloads, decrypts and merges the backup for `input`, fetches its attachments, then turns sync on with
 * that code. settings 'remote' (fresh install): the backup's settings and keys win; 'fill': local ones win.
 */
export function restoreFromCode(
  input: string,
  opts: { settings: 'remote' | 'fill'; onProgress?: (p: SyncProgress) => void },
): Promise<RestoreResult> {
  return exclusive(async () => {
    const code = normalizeRecoveryCode(input)
    if (!code) throw new SyncUserError('That isn’t a recovery code. It has 26 letters and numbers, like 7KQ2-M9XA-…')
    const progress = opts.onProgress ?? (() => undefined)
    progress({ label: 'Unlocking your backup' })
    const id = await identityFor(code)
    progress({ label: 'Downloading your backup' })
    let head: Awaited<ReturnType<typeof readHead>>
    try {
      head = await readHead(id)
    } catch (e) {
      if (e instanceof SyncHttpError && (e.code === 'unknown_id' || e.code === 'not_found')) head = 'missing'
      else throw e
    }
    if (head === 'missing' || head === 'unchanged') throw new SyncUserError('No backup found for this code. Check it and try again.')
    const { data, json } = await readBody(id, head)
    progress({ label: `Restoring ${data.conversations.length} ${data.conversations.length === 1 ? 'chat' : 'chats'}` })
    const { pending, ...counts } = await applySnapshot(data, { settings: opts.settings })

    const now = Date.now()
    const st = getState(id.syncId)
    adoptRemoteCounters(st, head.header, head.etag, now)
    rememberMerge(st, data, pending)
    st.remoteAt = head.header.updatedAt
    st.mergedPushId = head.header.pushId
    st.checkedAt = now
    st.lastHash = await sha256Hex(json)
    st.settingsBase = await settingsHash()
    st.dirty = true
    checkedThisSession.add(id.syncId)
    saveState(st)

    const downloads = await downloadPendingInner(id, st, progress)
    const prev = (await getSettings()).sync
    await updateSettings({ sync: { enabled: true, code, deviceId: prev?.deviceId ?? newId(), since: now } })
    void navigator.storage?.persist?.().catch(() => false)
    return { ...counts, attachments: downloads.done, failedAttachments: downloads.failed }
  })
}
