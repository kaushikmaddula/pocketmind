/**
 * Durable timers multiplexed over the DO's single alarm. Keys are '<module>:<rest>'; when one fires, core calls
 * `modules[<module>].onTimer('<rest>')`. A failing handler is retried with backoff (the timer is re-set), so work
 * isn't silently dropped.
 */
import type { BrainModule, Db, RouteContext, Timers } from '../contracts'

const RETRY_MS = [30_000, 120_000, 600_000]

export class AlarmTimers implements Timers {
  constructor(
    private readonly db: Db,
    private readonly storage: DurableObjectStorage,
  ) {}

  set(key: string, at: number): void {
    if (!key.includes(':')) throw new Error(`Timer key must be '<module>:<name>', got ${key}`)
    this.db.run('INSERT INTO timers (key, at, attempts) VALUES (?, ?, 0) ON CONFLICT(key) DO UPDATE SET at = excluded.at, attempts = 0', key, Math.floor(at))
    this.reschedule()
  }

  clear(key: string): void {
    this.db.run('DELETE FROM timers WHERE key = ?', key)
    this.reschedule()
  }

  list(prefix: string): { key: string; at: number }[] {
    return this.db.all<{ key: string; at: number }>(
      "SELECT key, at FROM timers WHERE key LIKE ? ESCAPE '\\' ORDER BY at",
      `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
    )
  }

  /** Points the DO alarm at the earliest timer (or clears it). */
  reschedule(): void {
    const next = this.db.one<{ at: number | null }>('SELECT MIN(at) AS at FROM timers')?.at
    const p = next == null ? this.storage.deleteAlarm() : this.storage.setAlarm(Math.max(next, Date.now() + 10))
    p.catch((err) => console.error('alarm schedule failed', err))
  }

  /** Runs due timers. Called from the DO's alarm(). */
  async fire(modules: BrainModule[], ctx: RouteContext, core: (key: string) => Promise<void>): Promise<number> {
    const now = Date.now()
    const due = this.db.all<{ key: string; at: number; attempts: number }>('SELECT key, at, attempts FROM timers WHERE at <= ? ORDER BY at LIMIT 50', now)
    for (const t of due) {
      // Delete first: a handler that sets the same key again (recurring schedules) must keep its new time.
      this.db.run('DELETE FROM timers WHERE key = ? AND at = ?', t.key, t.at)
    }
    let ran = 0
    await Promise.all(
      due.map(async (t) => {
        const i = t.key.indexOf(':')
        const name = t.key.slice(0, i)
        const rest = t.key.slice(i + 1)
        try {
          if (name === 'core') await core(rest)
          else {
            const mod = modules.find((m) => m.name === name)
            if (!mod?.onTimer) return
            await mod.onTimer(rest, ctx)
          }
          ran++
        } catch (err) {
          console.error('timer failed', t.key, err)
          const delay = RETRY_MS[t.attempts]
          if (delay !== undefined && !this.db.one('SELECT key FROM timers WHERE key = ?', t.key)) {
            this.db.run('INSERT INTO timers (key, at, attempts) VALUES (?, ?, ?)', t.key, Date.now() + delay, t.attempts + 1)
          }
        }
      }),
    )
    this.reschedule()
    return ran
  }
}
