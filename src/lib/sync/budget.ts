/**
 * Vercel Hobby Blob allows 2,000 writes ("advanced operations") a month and locks the store for 30 days
 * past that, so uploads slow down as this device's count for the calendar month climbs.
 */
export const MONTHLY_WRITE_LIMIT = 2000
/** Nothing uploads past this, not even "Sync now": the rest is headroom for other devices and the dashboard. */
export const HARD_CAP = 1900
export const FAST_TIER = 1000
export const SLOW_TIER = 1600

export const FAST_INTERVAL_MS = 3 * 60_000
export const SLOW_INTERVAL_MS = 20 * 60_000
export const DAILY_INTERVAL_MS = 24 * 60 * 60_000

/** Local calendar month, "2026-10". */
export function monthKey(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function startOfNextMonth(now: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime()
}

export interface WriteCounter {
  month: string
  puts: number
}

export function putsThisMonth(counter: WriteCounter, now: number): number {
  return counter.month === monthKey(now) ? counter.puts : 0
}

export function minPushInterval(puts: number): number {
  if (puts < FAST_TIER) return FAST_INTERVAL_MS
  if (puts < SLOW_TIER) return SLOW_INTERVAL_MS
  return DAILY_INTERVAL_MS
}

/** Earliest time an automatic snapshot upload may run. */
export function nextAutoPushAt(puts: number, lastPushAt: number | undefined, now: number): number {
  if (puts >= HARD_CAP) return startOfNextMonth(now)
  return lastPushAt === undefined ? now : lastPushAt + minPushInterval(puts)
}

export function canPut(puts: number, n = 1): boolean {
  return puts + n <= HARD_CAP
}
