import { PROVIDER_IDS, type Message, type ProviderId, type Usage } from '@/lib/types'

export type UsageRange = '7d' | '30d' | 'all'

export interface UsageRecord {
  createdAt: number
  modelKey?: string
  usage: Usage
}

export interface UsageTotals {
  costUsd: number
  messages: number
  inputTokens: number
  outputTokens: number
}

export interface UsageBucket {
  /** "2026-10-09" (day) or "2026-10" (month), local time */
  key: string
  /** local midnight at the bucket start, ms epoch */
  start: number
  costUsd: number
  messages: number
}

export interface UsageBreakdownItem extends UsageTotals {
  /** model key, or provider id / 'unknown' */
  key: string
  /** 0–1 of the range's cost (or of its messages when nothing cost anything) */
  share: number
}

export interface UsageSummary {
  totals: UsageTotals
  bucketSize: 'day' | 'month'
  buckets: UsageBucket[]
  /** every model, most expensive first */
  models: UsageBreakdownItem[]
  providers: UsageBreakdownItem[]
}

/** "All" switches to monthly bars beyond this many days. */
export const MAX_DAILY_BUCKETS = 90

const RANGE_DAYS: Record<Exclude<UsageRange, 'all'>, number> = { '7d': 7, '30d': 30 }

/** Only assistant messages that report usage count. */
export function toUsageRecord(m: Pick<Message, 'role' | 'usage' | 'modelKey' | 'createdAt'>): UsageRecord | null {
  if (m.role !== 'assistant' || !m.usage) return null
  return { createdAt: m.createdAt, modelKey: m.modelKey, usage: m.usage }
}

const pad = (n: number) => String(n).padStart(2, '0')

export function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function monthKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Calendar-day arithmetic in local time (DST-safe). */
function addDays(dayStart: number, n: number): number {
  const d = new Date(dayStart)
  d.setDate(d.getDate() + n)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function startOfMonth(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}

function addMonths(monthStart: number, n: number): number {
  const d = new Date(monthStart)
  return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime()
}

/** Local midnight of the first day in range, or undefined for "All". */
export function rangeStart(range: UsageRange, now: number): number | undefined {
  if (range === 'all') return undefined
  return addDays(startOfDay(now), -(RANGE_DAYS[range] - 1))
}

/** "openrouter:openai/gpt-4o:free" → "openrouter" */
export function providerOfKey(modelKey: string | undefined): ProviderId | 'unknown' {
  const prefix = modelKey?.split(':', 1)[0]
  return PROVIDER_IDS.find((p) => p === prefix) ?? 'unknown'
}

/** Model id part of a key, for models no longer in the catalog. */
export function modelIdOfKey(modelKey: string): string {
  const i = modelKey.indexOf(':')
  return i === -1 ? modelKey : modelKey.slice(i + 1)
}

const emptyTotals = (): UsageTotals => ({ costUsd: 0, messages: 0, inputTokens: 0, outputTokens: 0 })

const finite = (n: number | undefined) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)

function add(t: UsageTotals, u: Usage) {
  t.costUsd += finite(u.costUsd)
  t.messages += 1
  t.inputTokens += finite(u.inputTokens)
  t.outputTokens += finite(u.outputTokens)
}

function addTo(groups: Map<string, UsageTotals>, key: string, u: Usage) {
  let t = groups.get(key)
  if (!t) groups.set(key, (t = emptyTotals()))
  add(t, u)
}

function breakdown(groups: Map<string, UsageTotals>, totals: UsageTotals): UsageBreakdownItem[] {
  const byCost = totals.costUsd > 0
  return [...groups]
    .map(([key, t]) => ({
      key,
      ...t,
      share: byCost ? t.costUsd / totals.costUsd : totals.messages ? t.messages / totals.messages : 0,
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.messages - a.messages || a.key.localeCompare(b.key))
}

function makeBuckets(first: number, now: number, size: 'day' | 'month'): UsageBucket[] {
  const buckets: UsageBucket[] = []
  const end = size === 'day' ? startOfDay(now) : startOfMonth(now)
  let at = size === 'day' ? startOfDay(first) : startOfMonth(first)
  while (at <= end) {
    buckets.push({ key: size === 'day' ? dayKey(at) : monthKey(at), start: at, costUsd: 0, messages: 0 })
    at = size === 'day' ? addDays(at, 1) : addMonths(at, 1)
  }
  return buckets
}

export function aggregateUsage(records: UsageRecord[], range: UsageRange, now = Date.now()): UsageSummary {
  const from = rangeStart(range, now)
  const inRange = from === undefined ? records : records.filter((r) => r.createdAt >= from)

  const totals = emptyTotals()
  const models = new Map<string, UsageTotals>()
  const providers = new Map<string, UsageTotals>()
  let earliest = Infinity
  for (const r of inRange) {
    add(totals, r.usage)
    addTo(models, r.modelKey || 'unknown', r.usage)
    addTo(providers, providerOfKey(r.modelKey), r.usage)
    earliest = Math.min(earliest, r.createdAt)
  }

  let bucketSize: 'day' | 'month' = 'day'
  let first = from
  if (first === undefined) {
    // at least a week of bars so a brand-new history doesn't render one giant bar
    first = Math.min(Number.isFinite(earliest) ? earliest : now, addDays(startOfDay(now), -6))
    const days = Math.round((startOfDay(now) - startOfDay(first)) / 86_400_000) + 1
    if (days > MAX_DAILY_BUCKETS) bucketSize = 'month'
  }
  const buckets = makeBuckets(first, now, bucketSize)
  const index = new Map(buckets.map((b) => [b.key, b]))
  for (const r of inRange) {
    const bucket = index.get(bucketSize === 'day' ? dayKey(r.createdAt) : monthKey(r.createdAt))
    if (!bucket) continue
    bucket.costUsd += finite(r.usage.costUsd)
    bucket.messages += 1
  }

  return { totals, bucketSize, buckets, models: breakdown(models, totals), providers: breakdown(providers, totals) }
}
