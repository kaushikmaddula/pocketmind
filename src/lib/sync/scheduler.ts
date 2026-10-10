import { nextAutoPushAt } from './budget'
import type { PushOutcome } from './engine'

export const DEBOUNCE_MS = 20_000
export const BUSY_RETRY_MS = 5_000
export const PAUSED_RETRY_MS = 6 * 60 * 60_000
export const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000]
/** setTimeout overflows past ~24.8 days; long waits re-check hourly instead. */
const MAX_TIMER_MS = 60 * 60_000

export interface SchedulerDeps {
  /** uploads if anything changed; the engine re-checks the budget itself */
  push(): Promise<PushOutcome>
  budget(): { puts: number; lastPushAt?: number }
  /** persists the dirty flag so a reload still uploads pending changes */
  setDirty(dirty: boolean): void
  /** e.g. a chat reply is streaming */
  isBusy?(): boolean
  onError?(error: unknown): void
  now?(): number
}

/**
 * Decides when to upload: 20 s after the last change, never sooner than the write budget allows,
 * right away (budget permitting) when the app is hidden, and never when nothing changed.
 */
export class SyncScheduler {
  private dirty = false
  private seq = 0
  private lastChangeAt = 0
  private immediate = false
  private retryAt = 0
  private failures = 0
  private running = false
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly deps: SchedulerDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  get isDirty(): boolean {
    return this.dirty
  }

  start(initiallyDirty: boolean): void {
    this.stopped = false
    if (initiallyDirty) {
      this.dirty = true
      this.schedule()
    }
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
    this.timer = undefined
  }

  markDirty(): void {
    if (this.stopped) return
    this.seq++
    this.lastChangeAt = this.now()
    if (!this.dirty) {
      this.dirty = true
      this.deps.setDirty(true)
    }
    this.immediate = false
    this.schedule()
  }

  /** App going to the background: skip the debounce (the budget spacing still applies). */
  flush(): void {
    if (this.stopped || !this.dirty) return
    this.immediate = true
    this.schedule()
  }

  /** Earliest time the next upload may run. */
  dueAt(): number {
    const { puts, lastPushAt } = this.deps.budget()
    const now = this.now()
    const debounced = this.immediate ? now : this.lastChangeAt + DEBOUNCE_MS
    return Math.max(nextAutoPushAt(puts, lastPushAt, now), debounced, this.retryAt)
  }

  /** Re-arms the timer (also after the device wakes up, when frozen timers may have been skipped). */
  schedule(): void {
    if (this.stopped || !this.dirty || this.running) return
    clearTimeout(this.timer)
    this.timer = undefined
    const delay = this.dueAt() - this.now()
    if (delay <= 0) {
      void this.fire()
      return
    }
    this.timer = setTimeout(() => this.schedule(), Math.min(delay, MAX_TIMER_MS))
  }

  private async fire(): Promise<void> {
    if (this.stopped || !this.dirty || this.running) return
    if (this.deps.isBusy?.()) {
      this.timer = setTimeout(() => this.schedule(), BUSY_RETRY_MS)
      return
    }
    this.running = true
    const seqAtStart = this.seq
    let outcome: PushOutcome | 'error' = 'error'
    try {
      outcome = await this.deps.push()
      this.failures = 0
      this.retryAt = 0
    } catch (e) {
      this.retryAt = this.now() + BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)]!
      this.failures++
      this.deps.onError?.(e)
    } finally {
      this.running = false
    }
    if (outcome === 'off') return this.stop()
    if ((outcome === 'pushed' || outcome === 'unchanged') && this.seq === seqAtStart) {
      this.dirty = false
      this.immediate = false
      this.deps.setDirty(false)
    }
    if (outcome === 'paused') this.retryAt = this.now() + PAUSED_RETRY_MS
    if (outcome === 'not-due') this.retryAt = this.now() + BACKOFF_MS[0]!
    this.schedule()
  }
}
