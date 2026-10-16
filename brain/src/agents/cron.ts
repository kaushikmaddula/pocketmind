/**
 * 5-field cron ("min hour day-of-month month day-of-week"), evaluated in the owner's time zone.
 * Supports *, lists, ranges, steps, month/day names, 7 = Sunday and the @daily-style macros.
 * Day matching follows classic Vixie cron: when both day fields are restricted, a day matches if EITHER does.
 */
import { zonedParts, zonedToUtc } from './lib/time'

export class CronError extends Error {}

export interface Cron {
  source: string
  minutes: number[]
  hours: number[]
  doms: Set<number>
  months: Set<number>
  dows: Set<number>
  domRestricted: boolean
  dowRestricted: boolean
}

const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
}

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

interface FieldSpec {
  name: string
  min: number
  max: number
  names?: string[]
  /** value of names[0] */
  nameBase?: number
}

const FIELDS: FieldSpec[] = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
  { name: 'day of week', min: 0, max: 7, names: DOW_NAMES, nameBase: 0 },
]

function parseValue(raw: string, f: FieldSpec): number {
  const upper = raw.toUpperCase()
  if (f.names) {
    const i = f.names.indexOf(upper)
    if (i !== -1) return i + (f.nameBase ?? 0)
  }
  if (!/^\d+$/.test(raw)) throw new CronError(`"${raw}" is not a valid ${f.name}`)
  const n = Number(raw)
  if (n < f.min || n > f.max) throw new CronError(`${f.name} ${n} is out of range ${f.min}-${f.max}`)
  return n
}

function parseField(text: string, f: FieldSpec): Set<number> {
  const out = new Set<number>()
  for (const item of text.split(',')) {
    if (!item) throw new CronError(`empty item in ${f.name} field`)
    const [rangePart, stepPart, extra] = item.split('/')
    if (extra !== undefined || rangePart === undefined) throw new CronError(`"${item}" is not a valid ${f.name}`)
    let step = 1
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) throw new CronError(`step "${stepPart}" must be a positive number`)
      step = Number(stepPart)
    }
    let lo: number
    let hi: number
    if (rangePart === '*') {
      lo = f.min
      hi = f.name === 'day of week' ? 6 : f.max
    } else if (rangePart.includes('-')) {
      const [a, b, more] = rangePart.split('-')
      if (a === undefined || b === undefined || more !== undefined) throw new CronError(`"${rangePart}" is not a valid range`)
      lo = parseValue(a, f)
      hi = parseValue(b, f)
      if (lo > hi) throw new CronError(`range "${rangePart}" goes backwards`)
    } else {
      lo = parseValue(rangePart, f)
      // "5/15" means 5, 20, 35, 50 (start at 5, run to the end)
      hi = stepPart !== undefined ? (f.name === 'day of week' ? 6 : f.max) : lo
    }
    for (let v = lo; v <= hi; v += step) out.add(f.name === 'day of week' && v === 7 ? 0 : v)
  }
  return out
}

export function parseCron(expr: string): Cron {
  const source = expr.trim().replace(/\s+/g, ' ')
  const expanded = MACROS[source.toLowerCase()] ?? source
  const parts = expanded.split(' ')
  if (parts.length !== 5) throw new CronError(`cron needs 5 fields (minute hour day month weekday), got ${parts.length}`)
  const sets = parts.map((p, i) => parseField(p, FIELDS[i] as FieldSpec))
  const [minutes, hours, doms, months, dows] = sets as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>]
  return {
    source,
    minutes: [...minutes].sort((a, b) => a - b),
    hours: [...hours].sort((a, b) => a - b),
    doms,
    months,
    dows,
    domRestricted: !(parts[2] ?? '*').startsWith('*'),
    dowRestricted: !(parts[4] ?? '*').startsWith('*'),
  }
}

function dayMatches(c: Cron, year: number, month: number, day: number): boolean {
  if (!c.months.has(month)) return false
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  const domOk = c.doms.has(day)
  const dowOk = c.dows.has(dow)
  if (c.domRestricted && c.dowRestricted) return domOk || dowOk
  return domOk && dowOk
}

/** Search horizon: covers "29 Feb on a Monday"-style rare schedules. */
const MAX_DAYS = 366 * 8

/** First run strictly after `afterMs`, or undefined if the expression can never fire. */
export function nextRun(c: Cron, afterMs: number, tz: string): number | undefined {
  const start = zonedParts(afterMs, tz)
  const startDay = Date.UTC(start.year, start.month - 1, start.day)
  for (let i = 0; i < MAX_DAYS; i++) {
    const d = new Date(startDay + i * 86_400_000)
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() + 1
    const day = d.getUTCDate()
    if (!dayMatches(c, y, m, day)) continue
    for (const h of c.hours) {
      if (i === 0 && h < start.hour) continue
      for (const min of c.minutes) {
        if (i === 0 && h === start.hour && min <= start.minute) continue
        const t = zonedToUtc(y, m, day, h, min, tz)
        if (t !== undefined && t > afterMs) return t
      }
    }
  }
  return undefined
}

export function nextRuns(c: Cron, afterMs: number, tz: string, count: number): number[] {
  const out: number[] = []
  let t = afterMs
  for (let i = 0; i < count; i++) {
    const n = nextRun(c, t, tz)
    if (n === undefined) break
    out.push(n)
    t = n
  }
  return out
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Plain-English summary for the common shapes; falls back to the expression itself. */
export function describeCron(c: Cron): string {
  const [mi, h, dom, mon, dow] = c.source.startsWith('@') ? (MACROS[c.source.toLowerCase()] ?? c.source).split(' ') : c.source.split(' ')
  const simpleTime = /^\d+$/.test(mi ?? '') && /^\d+$/.test(h ?? '')
  const at = simpleTime ? `at ${pad(Number(h))}:${pad(Number(mi))}` : ''
  if (simpleTime && dom === '*' && mon === '*') {
    if (dow === '*') return `Every day ${at}`
    if (dow === '1-5' || dow?.toUpperCase() === 'MON-FRI') return `Weekdays ${at}`
    if (/^\d$/.test(dow ?? '')) {
      const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
      return `Every ${names[Number(dow)]} ${at}`
    }
  }
  if (simpleTime && /^\d+$/.test(dom ?? '') && mon === '*' && dow === '*') return `Day ${dom} of every month ${at}`
  if (mi === '0' && h === '*' && dom === '*' && mon === '*' && dow === '*') return 'Every hour'
  const everyMin = /^\*\/(\d+)$/.exec(mi ?? '')
  if (everyMin && h === '*' && dom === '*' && mon === '*' && dow === '*') return `Every ${everyMin[1]} minutes`
  return `Cron ${c.source}`
}
