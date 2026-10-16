/**
 * get_time: the current time anywhere, and calendar maths models routinely get wrong ("how many days until…",
 * "what date is 90 days after…", "time in London when it's 9 pm here"). Pure Intl; place names resolve to a
 * timezone through the geocoder.
 */
import type { Tool } from '../contracts'
import { geocode, placeLabel } from './util/geo'
import { str } from './util/text'

const ABBREVIATIONS: Record<string, string> = {
  IST: 'Asia/Kolkata', UTC: 'UTC', GMT: 'UTC', Z: 'UTC', BST: 'Europe/London', WET: 'Europe/Lisbon', CET: 'Europe/Paris',
  CEST: 'Europe/Paris', EET: 'Europe/Athens', MSK: 'Europe/Moscow', GST: 'Asia/Dubai', PKT: 'Asia/Karachi',
  NPT: 'Asia/Kathmandu', BDT: 'Asia/Dhaka', ICT: 'Asia/Bangkok', SGT: 'Asia/Singapore', HKT: 'Asia/Hong_Kong',
  JST: 'Asia/Tokyo', KST: 'Asia/Seoul', AEST: 'Australia/Sydney', AEDT: 'Australia/Sydney',
  NZST: 'Pacific/Auckland', EST: 'America/New_York', EDT: 'America/New_York', CST: 'America/Chicago', CDT: 'America/Chicago',
  MST: 'America/Denver', MDT: 'America/Denver', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles',
}

export function isValidZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export function zonedParts(d: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(d)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') }
}

/** Minutes ahead of UTC for that zone at that instant (+330 for IST). */
export function offsetMinutes(d: Date, timeZone: string): number {
  const p = zonedParts(d, timeZone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60_000)
}

/** Wall-clock time in a zone → the real instant (handles DST by re-checking the offset). */
export function zonedToUtc(p: Omit<ZonedParts, 'second'> & { second?: number }, timeZone: string): Date {
  const guess = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second ?? 0)
  let t = guess - offsetMinutes(new Date(guess), timeZone) * 60_000
  t = guess - offsetMinutes(new Date(t), timeZone) * 60_000
  return new Date(t)
}

export function formatOffset(min: number): string {
  const sign = min >= 0 ? '+' : '-'
  const a = Math.abs(min)
  return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`
}

export function formatIn(d: Date, timeZone: string, withTime = true): string {
  const date = new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d)
  if (!withTime) return date
  const time = new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
  return `${date}, ${time} (${formatOffset(offsetMinutes(d, timeZone))})`
}

/** Parses "2026-12-25", "2026-12-25 18:30", "2026-12-25T18:30:00" as wall time in `timeZone`; ISO with Z/offset as an instant. */
export function parseDateIn(raw: string, timeZone: string): { date: Date; hasTime: boolean } | undefined {
  const s = raw.trim()
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) && s.includes('T')) {
    const t = Date.parse(s)
    return Number.isNaN(t) ? undefined : { date: new Date(t), hasTime: true }
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (!m) return undefined
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number) as number[]
  if (month! < 1 || month! > 12 || day! < 1 || day! > 31) return undefined
  return { date: zonedToUtc({ year: year!, month: month!, day: day!, hour: hour!, minute: minute!, second: second! }, timeZone), hasTime: Boolean(m[4]) }
}

/** Calendar-day difference between two instants as seen in `timeZone`. */
export function calendarDays(from: Date, to: Date, timeZone: string): number {
  const a = zonedParts(from, timeZone)
  const b = zonedParts(to, timeZone)
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000)
}

export interface AddSpec {
  years?: number
  months?: number
  weeks?: number
  days?: number
  hours?: number
  minutes?: number
}

/** Adds calendar units in `timeZone` (month ends clamp: 31 Jan + 1 month = 28/29 Feb). */
export function addTo(d: Date, add: AddSpec, timeZone: string): Date {
  const p = zonedParts(d, timeZone)
  const totalMonths = p.month - 1 + (add.months ?? 0) + (add.years ?? 0) * 12
  const year = p.year + Math.floor(totalMonths / 12)
  const month = (((totalMonths % 12) + 12) % 12) + 1
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const day = Math.min(p.day, lastDay)
  const base = zonedToUtc({ year, month, day, hour: p.hour, minute: p.minute, second: p.second }, timeZone)
  const plusDays = (add.days ?? 0) + (add.weeks ?? 0) * 7
  const shifted = plusDays
    ? (() => {
        const q = zonedParts(base, timeZone)
        const t = new Date(Date.UTC(q.year, q.month - 1, q.day + plusDays))
        return zonedToUtc({ year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), hour: q.hour, minute: q.minute, second: q.second }, timeZone)
      })()
    : base
  return new Date(shifted.getTime() + ((add.hours ?? 0) * 60 + (add.minutes ?? 0)) * 60_000)
}

function describeSpan(days: number): string {
  const a = Math.abs(days)
  const parts: string[] = [`${a} day${a === 1 ? '' : 's'}`]
  if (a >= 7) parts.push(`${Math.floor(a / 7)} weeks ${a % 7} days`)
  if (a >= 60) parts.push(`~${(a / 30.4375).toFixed(1)} months`)
  return parts.join(' / ')
}

async function resolveZone(raw: string, signal?: AbortSignal): Promise<{ zone: string; label: string }> {
  const s = raw.trim()
  const abbr = ABBREVIATIONS[s.toUpperCase()]
  if (abbr) return { zone: abbr, label: `${s.toUpperCase()} (${abbr})` }
  if (isValidZone(s)) return { zone: s, label: s }
  const place = await geocode(s, { signal })
  if (!place.timezone) throw new Error(`No timezone known for ${s}`)
  return { zone: place.timezone, label: `${placeLabel(place)} (${place.timezone})` }
}

export const getTime: Tool = {
  name: 'get_time',
  description:
    'Current date and time in any timezone or city, plus exact date maths: days until/since a date, the date N ' +
    'days/weeks/months after a date, and converting a time between zones. Use it instead of computing dates ' +
    'yourself (deadlines, countdowns, "what day of the week", meeting times abroad).',
  parameters: {
    type: 'object',
    properties: {
      timezone: { type: 'string', description: 'IANA zone ("Europe/London"), abbreviation ("PST") or a city ("New York"). Default: the owner\'s timezone.' },
      date: { type: 'string', description: 'Target date/time "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" (in `timezone`) — returns how far it is from now (or from `from`).' },
      from: { type: 'string', description: 'Start date for date maths (default now).' },
      add: {
        type: 'object',
        description: 'Add to `from` (or now), e.g. {"days": 90} or {"months": 6}. Negative values subtract.',
        properties: { years: { type: 'number' }, months: { type: 'number' }, weeks: { type: 'number' }, days: { type: 'number' }, hours: { type: 'number' }, minutes: { type: 'number' } },
        additionalProperties: false,
      },
      convertTo: { type: 'string', description: 'Also show the result in this zone/city, e.g. convert 9 pm IST to "London".' },
    },
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => (str(args.date) ? `Counting days to ${str(args.date)}` : `Checking the time${str(args.timezone) ? ` in ${str(args.timezone)}` : ''}`),
  async run(args, ctx) {
    let home = 'Asia/Kolkata'
    try {
      home = ctx.settings().timezone || home
    } catch {
      // IST
    }
    const now = ctx.now()
    let zone = home
    let zoneLabel = home
    try {
      if (str(args.timezone)) ({ zone, label: zoneLabel } = await resolveZone(str(args.timezone), ctx.signal))
    } catch (e) {
      return { content: `Error: unknown timezone or place "${str(args.timezone)}" (${(e as Error).message}).`, isError: true }
    }
    const lines: string[] = []
    lines.push(`Now in ${zoneLabel}: ${formatIn(now, zone)}`)
    if (zone !== home) lines.push(`Owner's time (${home}): ${formatIn(now, home)}`)

    let base = now
    let baseHasTime = true
    if (str(args.from)) {
      const p = parseDateIn(str(args.from), zone)
      if (!p) return { content: `Error: can't read from="${str(args.from)}"; use YYYY-MM-DD or YYYY-MM-DD HH:mm.`, isError: true }
      base = p.date
      baseHasTime = p.hasTime
    }
    let result: Date | undefined
    let resultHasTime = baseHasTime
    if (args.add && typeof args.add === 'object') {
      result = addTo(base, args.add as AddSpec, zone)
      const spec = Object.entries(args.add as Record<string, number>).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' ')
      // "90 days from today" wants a date; "+3 hours" or a from with a time wants the time too
      resultHasTime = /hours|minutes/.test(spec) || (Boolean(str(args.from)) && baseHasTime)
      lines.push(`${str(args.from) ? formatIn(base, zone, baseHasTime) : 'Now'} + ${spec} = ${formatIn(result, zone, resultHasTime)}`)
    }
    if (str(args.date)) {
      const p = parseDateIn(str(args.date), zone)
      if (!p) return { content: `Error: can't read date="${str(args.date)}"; use YYYY-MM-DD or YYYY-MM-DD HH:mm.`, isError: true }
      result = p.date
      resultHasTime = p.hasTime
      const days = calendarDays(base, p.date, zone)
      const ref = str(args.from) ? formatIn(base, zone, baseHasTime) : 'today'
      if (days === 0) lines.push(`${formatIn(p.date, zone, p.hasTime)} is ${str(args.from) ? 'the same day' : 'today'}.`)
      else lines.push(`${formatIn(p.date, zone, p.hasTime)} is ${describeSpan(days)} ${days > 0 ? 'after' : 'before'} ${ref}.`)
      if (p.hasTime) {
        const ms = p.date.getTime() - base.getTime()
        const h = Math.floor(Math.abs(ms) / 3_600_000)
        const m = Math.floor((Math.abs(ms) % 3_600_000) / 60_000)
        lines.push(`Exact difference: ${ms < 0 ? '-' : ''}${h} h ${m} min.`)
      }
    }
    if (str(args.convertTo)) {
      try {
        const target = await resolveZone(str(args.convertTo), ctx.signal)
        const instant = result ?? base
        lines.push(`In ${target.label}: ${formatIn(instant, target.zone)}`)
      } catch (e) {
        lines.push(`(Couldn't resolve "${str(args.convertTo)}": ${(e as Error).message})`)
      }
    }
    return { content: lines.join('\n') }
  },
}
