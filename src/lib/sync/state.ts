import { create } from 'zustand'
import { monthKey, putsThisMonth } from './budget'

/** A cloud attachment this install still has to download (restore or another device's upload). */
export interface PendingAttachment {
  messageId: string
  kind: 'attachment' | 'image'
  /** metadata without the blob, in the order it had in the message */
  meta: Record<string, unknown> & { id: string; mimeType: string }
  index: number
  parts: number
}

/** Device-local bookkeeping. Lives in localStorage, keyed to one sync id; never uploaded as-is. */
export interface SyncState {
  syncId: string
  month: string
  puts: number
  /** changes since the last successful upload (survives reloads) */
  dirty: boolean
  lastPushAt?: number
  /** SHA-256 of the last snapshot JSON this device uploaded or merged */
  lastHash?: string
  /** encrypted bytes of the last snapshot */
  lastSize?: number
  /** bank of the snapshot currently in the cloud */
  bank: 0 | 1
  /** ETag of the cloud part 0 as last seen */
  etag0?: string
  /** updatedAt of the newest cloud snapshot seen */
  remoteAt?: number
  /** pushId of the last other-install snapshot merged here */
  mergedPushId?: string
  /** last successful look at the cloud copy */
  checkedAt?: number
  /** hash of the synced settings at the last push/merge; tells whether local settings changed since */
  settingsBase?: string
  /** when this install claimed the namespace (the server's registry copy can lag up to a minute) */
  registeredAt?: number
  /** attachment/image id → uploaded part count */
  att: Record<string, number>
  pending: Record<string, PendingAttachment>
}

const STORAGE_KEY = 'pocketmind.sync.state'

export function freshState(syncId: string, now = Date.now()): SyncState {
  return { syncId, month: monthKey(now), puts: 0, dirty: false, bank: 0, att: {}, pending: {} }
}

export function loadState(syncId: string): SyncState {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<SyncState> | null
    if (raw && raw.syncId === syncId) {
      return { ...freshState(syncId), ...raw, att: raw.att ?? {}, pending: raw.pending ?? {} } as SyncState
    }
  } catch {
    // corrupt or unavailable: start over (attachments may re-upload once)
  }
  return freshState(syncId)
}

export function saveState(state: SyncState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // storage full/unavailable: bookkeeping is best-effort
  }
  useSyncStatus.setState({ state: summarize(state) })
}

export function clearState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // unavailable
  }
  useSyncStatus.setState({ state: undefined, error: undefined })
}

export function countPuts(state: SyncState, n: number, now = Date.now()): void {
  const month = monthKey(now)
  if (state.month !== month) {
    state.month = month
    state.puts = 0
  }
  state.puts += n
}

export function currentPuts(state: SyncState, now = Date.now()): number {
  return putsThisMonth(state, now)
}

export interface SyncSummary {
  syncId: string
  lastPushAt?: number
  checkedAt?: number
  lastSize?: number
  puts: number
  dirty: boolean
  pendingDownloads: number
}

function summarize(state: SyncState): SyncSummary {
  return {
    syncId: state.syncId,
    lastPushAt: state.lastPushAt,
    checkedAt: state.checkedAt,
    lastSize: state.lastSize,
    puts: currentPuts(state),
    dirty: state.dirty,
    pendingDownloads: Object.keys(state.pending).length,
  }
}

export interface SyncProgress {
  label: string
  done?: number
  total?: number
}

interface SyncStatusStore {
  busy: boolean
  progress?: SyncProgress
  /** friendly message of the last background failure; cleared by the next success */
  error?: string
  state?: SyncSummary
}

export const useSyncStatus = create<SyncStatusStore>(() => ({ busy: false }))

export function publishState(state: SyncState): void {
  useSyncStatus.setState({ state: summarize(state) })
}
