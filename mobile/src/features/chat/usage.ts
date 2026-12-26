import type { UsageSummary } from '@shared/protocol'

export type UsageDay = UsageSummary['byDay'][number]
export type UsageMetric = 'usd' | 'tokens'

/** Brain dates are local calendar labels, not instants. Use UTC only for calendar arithmetic. */
export function calendarDays(rows: UsageDay[], count: 7 | 30, timeZone: string | undefined, now: number): UsageDay[] {
  const result: UsageDay[] = []
  let today: string
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    today = ['year', 'month', 'day'].map((component) => parts.find((part) => part.type === component)?.value).join('-')
  } catch {
    today = new Date(now).toISOString().slice(0, 10)
  }
  const byDate = new Map(rows.map((row) => [row.day, row]))
  const end = Date.parse(today + 'T00:00:00Z')
  for (let i = count - 1; i >= 0; i--) {
    const day = new Date(end - i * 86_400_000).toISOString().slice(0, 10)
    result.push(byDate.get(day) ?? { day, tokens: 0, usd: 0 })
  }
  return result
}

export function dayLabel(day: string) {
  return new Date(day + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export function fraction(n: number, total: number): number {
  return total > 0 ? Math.max(0, Math.min(1, n / total)) : 0
}
