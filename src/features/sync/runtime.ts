import { toast } from '@/components/ui'
import { runWhenIdle } from '@/lib/catalog/autoRefresh'
import { db } from '@/lib/db'
import { isChatActive } from '@/lib/providers/activity'
import { getSettings } from '@/lib/settings'
import { checkRemote, downloadPending, getState, hasPendingDownloads, identityFor, pushSnapshot } from '@/lib/sync/engine'
import { friendlySyncError, isOffline, isTransient } from '@/lib/sync/errors'
import { SyncScheduler } from '@/lib/sync/scheduler'
import { currentPuts, saveState, useSyncStatus, publishState } from '@/lib/sync/state'

/** Another look at the cloud copy when the app comes back after this long. */
export const CHECK_EVERY_MS = 10 * 60_000

const toastedThisSession = new Set<string>()

/** Background failures: a status line in Settings, and at most one toast per kind per session. */
export function reportSyncError(e: unknown, registeredAt?: number): void {
  if (isTransient(e, registeredAt) && !isOffline(e)) return
  const message = friendlySyncError(e)
  useSyncStatus.setState({ error: message })
  if (isOffline(e) || toastedThisSession.has(message)) return
  toastedThisSession.add(message)
  toast(message, { kind: 'error' })
}

async function track<T>(run: () => Promise<T>): Promise<T> {
  useSyncStatus.setState({ busy: true })
  try {
    const result = await run()
    useSyncStatus.setState({ error: undefined })
    return result
  } finally {
    useSyncStatus.setState({ busy: false })
  }
}

function valueAt(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
}

/**
 * Settings writes that only touch device-local fields (sync config, app lock) don't need an upload.
 * Dexie reports every array as modified on put(), so values are compared, not just keys.
 */
export function touchesSyncedSettings(mods: Record<string, unknown>, existing: unknown): boolean {
  return Object.entries(mods).some(([k, v]) => !/^(sync|lock)(\.|$)/.test(k) && JSON.stringify(v) !== JSON.stringify(valueAt(existing, k)))
}

/**
 * Background cloud sync for the current session: Dexie hooks mark changes, the scheduler uploads
 * within the write budget, and the cloud copy is checked after launch and when the app returns.
 * Everything waits for idle time and never runs while a reply streams. Returns a stop function.
 */
export function startSync(): () => void {
  let syncId: string | undefined
  let stopped = false
  const state = () => (syncId ? getState(syncId) : undefined)
  const report = (e: unknown) => reportSyncError(e, state()?.registeredAt)

  const scheduler = new SyncScheduler({
    push: () => track(() => pushSnapshot()),
    budget: () => {
      const st = state()
      return st ? { puts: currentPuts(st), lastPushAt: st.lastPushAt } : { puts: 0 }
    },
    setDirty: (dirty) => {
      const st = state()
      if (st && st.dirty !== dirty) {
        st.dirty = dirty
        saveState(st)
      }
    },
    isBusy: isChatActive,
    onError: report,
  })

  const onChange = () => {
    scheduler.markDirty()
  }
  const onSettingsUpdate = (mods: object, _key: unknown, existing: unknown) => {
    if (touchesSyncedSettings(mods as Record<string, unknown>, existing)) scheduler.markDirty()
  }
  const tables = [db.conversations, db.messages, db.memories, db.assistants, db.prompts] as const
  for (const t of tables) {
    t.hook('creating', onChange)
    t.hook('updating', onChange)
    t.hook('deleting', onChange)
  }
  db.settings.hook('creating', onChange)
  db.settings.hook('updating', onSettingsUpdate)

  let checking = false
  const check = async () => {
    if (checking || stopped) return
    checking = true
    try {
      const outcome = await track(() => checkRemote())
      if (outcome === 'empty' || outcome === 'damaged') scheduler.markDirty()
      if (syncId && hasPendingDownloads(syncId)) await track(() => downloadPending())
      scheduler.schedule()
    } catch (e) {
      report(e)
    } finally {
      checking = false
    }
  }
  const maybeCheck = () => {
    const st = state()
    if (st && Date.now() - (st.checkedAt ?? 0) >= CHECK_EVERY_MS) void check()
  }

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') scheduler.flush()
    else {
      scheduler.schedule()
      maybeCheck()
    }
  }
  const onPageHide = () => scheduler.flush()
  const onOnline = () => {
    scheduler.schedule()
    maybeCheck()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('online', onOnline)

  const cancelIdle = runWhenIdle(() => {
    void (async () => {
      const cfg = (await getSettings()).sync
      if (stopped || !cfg?.enabled) return
      const id = await identityFor(cfg.code)
      if (stopped) return
      syncId = id.syncId
      const st = getState(syncId)
      publishState(st)
      if (scheduler.isDirty && !st.dirty) {
        st.dirty = true
        saveState(st)
      }
      await check()
      scheduler.start(st.dirty)
    })().catch(report)
  })

  return () => {
    stopped = true
    cancelIdle()
    scheduler.stop()
    for (const t of tables) {
      t.hook('creating').unsubscribe(onChange)
      t.hook('updating').unsubscribe(onChange)
      t.hook('deleting').unsubscribe(onChange)
    }
    db.settings.hook('creating').unsubscribe(onChange)
    db.settings.hook('updating').unsubscribe(onSettingsUpdate)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('online', onOnline)
  }
}
