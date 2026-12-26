/**
 * Time-zone maths without a date library: Intl gives wall-clock parts for an instant; offsets are derived from that.
 * The owner lives in IST (no DST) but every helper is DST-safe so schedules keep working if the timezone changes.
 */

export const DEFAULT_TZ = 'Asia/Kolkata'

export interface ZonedParts {
  year: number
  month: number // 1-12
  day: number
  hour: number
  minute: number
  second: number
  weekday: number // 0 = Sunday
}

const formatters = new Map<string, Intl.DateTimeFormat>()
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    })
    formatters.set(tz, f)
  }
  return f
}

export function isValidTimeZone(tz: string): boolean {
  try {
    formatter(tz)
    return true
  } catch {
    return false
  }
}

export function safeTz(tz: string | undefined): string {
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_TZ
}

export function zonedParts(ms: number, tz: string): ZonedParts {
  const parts: Record<string, string> = {}
  for (const p of formatter(tz).formatToParts(new Date(ms))) parts[p.type] = p.value
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS[parts.weekday ?? 'Sun'] ?? 0,
  }
}

/** local wall clock minus UTC, in ms (IST = +19_800_000) */
export function tzOffsetMs(ms: number, tz: string): number {
  const whole = Math.floor(ms / 1000) * 1000
  const p = zonedParts(whole, tz)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole
}

/** UTC instant for a local wall-clock time; undefined when that time doesn't exist (skipped by a DST jump). */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, tz: string): number | undefined {
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  // two passes: the offset at the guessed instant can differ from the offset at the wall time near DST changes
  let t = wall - tzOffsetMs(wall, tz)
  const refined = wall - tzOffsetMs(t, tz)
  if (refined !== t) t = refined
  const p = zonedParts(t, tz)
  if (p.year !== year || p.month !== month || p.day !== day || p.hour !== hour || p.minute !== minute) return undefined
  return t
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "2026-10-16" in the given zone */
export function localDate(ms: number, tz: string): string {
  const p = zonedParts(ms, tz)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/** Start (inclusive) and end (exclusive) of the local day containing `ms`, plus `addDays`. */
export function localDayRange(ms: number, tz: string, addDays = 0): { start: number; end: number } {
  const p = zonedParts(ms, tz)
  const base = Date.UTC(p.year, p.month - 1, p.day + addDays)
  const d = new Date(base)
  const n = new Date(base + 86_400_000)
  const start = zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, 0, tz) ?? base - tzOffsetMs(base, tz)
  const end = zonedToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), 0, 0, tz) ?? start + 86_400_000
  return { start, end }
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Sat 17 Oct 2026, 09:00" — built by hand so it reads the same on every runtime's ICU data. */
export function formatLocal(ms: number, tz: string, opts: { date?: boolean; time?: boolean } = {}): string {
  const p = zonedParts(ms, tz)
  const date = `${DAY_NAMES[p.weekday]} ${p.day} ${MONTH_NAMES[p.month - 1]} ${p.year}`
  const time = `${pad(p.hour)}:${pad(p.minute)}`
  if (opts.date === false) return time
  if (opts.time === false) return date
  return `${date}, ${time}`
}

/** ISO string with the zone's offset, e.g. "2026-10-17T09:00:00+05:30" (what Google Calendar wants). */
export function isoInZone(ms: number, tz: string): string {
  const p = zonedParts(ms, tz)
  const off = Math.round(tzOffsetMs(ms, tz) / 60_000)
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/

/**
 * Parses what a model typically writes: "2026-10-17T09:00" (local to the owner), "2026-10-17" (local midnight),
 * a full ISO string with Z/offset, or epoch ms. Returns epoch ms or undefined.
 */
export function parseDateTime(input: unknown, tz: string): number | undefined {
  if (typeof input === 'number' && Number.isFinite(input)) return input > 1e11 ? input : input * 1000
  if (typeof input !== 'string') return undefined
  const s = input.trim()
  if (/^\d{10,13}$/.test(s)) return parseDateTime(Number(s), tz)
  const m = LOCAL_RE.exec(s)
  if (m) {
    const [, y, mo, d, h, mi] = m
    return zonedToUtc(Number(y), Number(mo), Number(d), Number(h ?? 0), Number(mi ?? 0), tz)
  }
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const t = Date.parse(s)
    return Number.isFinite(t) ? t : undefined
  }
  return undefined
}
