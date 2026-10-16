/**
 * Friendly schedule ⇄ 5-field cron ("m h dom mon dow", owner's timezone, as in Schedule.cron).
 * The editor only ever produces the shapes below; anything else is shown as "Custom" and kept as-is.
 */
export type Frequency = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'hourly' | 'every_hours'

export interface FriendlySchedule {
  frequency: Frequency
  hour: number
  minute: number
  /** 0 = Sunday … 6 = Saturday (weekly) */
  days: number[]
  /** 1–28 (monthly; capped so every month has it) */
  dayOfMonth: number
  /** 2–12 (every_hours) */
  everyHours: number
}

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export const DEFAULT_SCHEDULE: FriendlySchedule = { frequency: 'daily', hour: 7, minute: 30, days: [1], dayOfMonth: 1, everyHours: 6 }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)))

export function buildCron(s: FriendlySchedule): string {
  const m = clamp(s.minute, 0, 59)
  const h = clamp(s.hour, 0, 23)
  switch (s.frequency) {
    case 'daily':
      return `${m} ${h} * * *`
    case 'weekdays':
      return `${m} ${h} * * 1-5`
    case 'weekly': {
      const days = [...new Set(s.days.map((d) => clamp(d, 0, 6)))].sort((a, b) => a - b)
      return `${m} ${h} * * ${days.length ? days.join(',') : '1'}`
    }
    case 'monthly':
      return `${m} ${h} ${clamp(s.dayOfMonth, 1, 28)} * *`
    case 'hourly':
      return `${m} * * * *`
    case 'every_hours':
      return `${m} */${clamp(s.everyHours, 2, 12)} * * *`
  }
}

const INT = /^\d+$/

function num(field: string, lo: number, hi: number): number | null {
  if (!INT.test(field)) return null
  const n = Number(field)
  return n >= lo && n <= hi ? n : null
}

/** The friendly form of a cron string, or null if it isn't one the editor can show. */
export function parseCron(cron: string): FriendlySchedule | null {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return null
  const [mi, ho, dom, mon, dow] = parts as [string, string, string, string, string]
  const minute = num(mi, 0, 59)
  if (minute === null || mon !== '*') return null
  const base = { ...DEFAULT_SCHEDULE, minute }

  if (ho === '*' && dom === '*' && dow === '*') return { ...base, frequency: 'hourly', hour: 0 }
  const every = ho.match(/^\*\/(\d+)$/)
  if (every && dom === '*' && dow === '*') {
    const n = Number(every[1])
    return n >= 2 && n <= 12 ? { ...base, frequency: 'every_hours', hour: 0, everyHours: n } : null
  }
  const hour = num(ho, 0, 23)
  if (hour === null) return null
  if (dom === '*' && dow === '*') return { ...base, hour, frequency: 'daily' }
  if (dom === '*' && dow === '1-5') return { ...base, hour, frequency: 'weekdays' }
  if (dom === '*' && /^[0-7](,[0-7])*$/.test(dow)) {
    const days = [...new Set(dow.split(',').map((d) => Number(d) % 7))].sort((a, b) => a - b)
    return { ...base, hour, frequency: 'weekly', days }
  }
  if (dow === '*') {
    const d = num(dom, 1, 28)
    if (d !== null) return { ...base, hour, frequency: 'monthly', dayOfMonth: d }
  }
  return null
}

export function isValidCron(cron: string): boolean {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return false
  const field = /^(\*|\d+)(-\d+)?(\/\d+)?(,(\*|\d+)(-\d+)?(\/\d+)?)*$/
  return parts.every((p) => field.test(p))
}

export function formatTime(hour: number, minute: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12
  return `${h12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
}

/** "Every day at 7:30 AM" — what the schedules list shows. */
export function describeCron(cron: string): string {
  const s = parseCron(cron)
  if (!s) return `Custom (${cron.trim()})`
  const at = formatTime(s.hour, s.minute)
  switch (s.frequency) {
    case 'daily':
      return `Every day at ${at}`
    case 'weekdays':
      return `Weekdays at ${at}`
    case 'weekly':
      return s.days.length === 7 ? `Every day at ${at}` : `Every ${s.days.map((d) => DAY_NAMES[d]).join(', ')} at ${at}`
    case 'monthly':
      return `Monthly on day ${s.dayOfMonth} at ${at}`
    case 'hourly':
      return s.minute === 0 ? 'Every hour' : `Every hour at :${String(s.minute).padStart(2, '0')}`
    case 'every_hours':
      return `Every ${s.everyHours} hours`
  }
}
