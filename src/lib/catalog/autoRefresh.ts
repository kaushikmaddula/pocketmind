import { db } from '@/lib/db'
import { isChatActive } from '@/lib/providers/activity'
import { getSettings } from '@/lib/settings'
import { fingerprintKeys } from './fingerprint'
import { isCatalogStale, startRefresh } from './refresh'

export const LAUNCH_DELAY_MS = 2000
export const IDLE_TIMEOUT_MS = 2000
export const BUSY_RECHECK_MS = 2000
export const MAX_DEFER_MS = 60_000

export interface IdleOptions {
  /** defer while this is true (default: a chat request is streaming) */
  isBusy?(): boolean
  /** ms since page load (default performance.now()) */
  sinceLaunchMs?: number
}

interface IdleGlobal {
  requestIdleCallback?(cb: () => void, opts?: { timeout?: number }): number
  cancelIdleCallback?(id: number): void
}

/**
 * Runs `task` off the critical path: no sooner than LAUNCH_DELAY_MS after page load, in an idle callback
 * (or after IDLE_TIMEOUT_MS), and not while a chat request is streaming (gives up waiting after MAX_DEFER_MS).
 * Returns a cancel function.
 */
export function runWhenIdle(task: () => void, opts: IdleOptions = {}): () => void {
  const isBusy = opts.isBusy ?? isChatActive
  const sinceLaunch = opts.sinceLaunchMs ?? (typeof performance !== 'undefined' ? performance.now() : LAUNCH_DELAY_MS)
  const g = globalThis as IdleGlobal
  const started = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let idleId: number | undefined
  let cancelled = false

  const attempt = () => {
    idleId = undefined
    if (cancelled) return
    if (isBusy() && Date.now() - started < MAX_DEFER_MS) {
      timer = setTimeout(whenIdle, BUSY_RECHECK_MS)
      return
    }
    task()
  }
  const whenIdle = () => {
    if (cancelled) return
    if (typeof g.requestIdleCallback === 'function') idleId = g.requestIdleCallback(attempt, { timeout: IDLE_TIMEOUT_MS })
    else attempt()
  }
  timer = setTimeout(whenIdle, Math.max(0, LAUNCH_DELAY_MS - sinceLaunch))

  return () => {
    cancelled = true
    clearTimeout(timer)
    if (idleId !== undefined) g.cancelIdleCallback?.(idleId)
  }
}

/** Re-reads keys and catalog meta when it finally runs (keys may have changed meanwhile); refreshes if still stale. */
export async function refreshIfStale(): Promise<void> {
  const { keys } = await getSettings()
  const meta = (await db.meta.get('catalog')) ?? null
  if (isCatalogStale(meta, fingerprintKeys(keys))) await startRefresh(keys)
}

let pending: (() => void) | undefined

/** Background staleness refresh that keeps the network free for the first message after launch. */
export function scheduleIdleRefresh(): void {
  if (pending) return
  pending = runWhenIdle(() => {
    pending = undefined
    refreshIfStale().catch(() => undefined)
  })
}

export function cancelIdleRefresh(): void {
  pending?.()
  pending = undefined
}
