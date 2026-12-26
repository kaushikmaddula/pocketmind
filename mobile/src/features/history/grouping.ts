/* Ported from the v1 web app (src/features/history/grouping.ts). */
import type { Conversation } from '@shared/protocol'

export type HistoryGroupKey = 'pinned' | 'today' | 'yesterday' | 'week' | 'month' | 'older'

export interface HistoryGroup {
  key: HistoryGroupKey
  label: string
  items: Conversation[]
}

const LABELS: Record<HistoryGroupKey, string> = {
  pinned: 'Pinned',
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'Previous 7 days',
  month: 'Previous 30 days',
  older: 'Older',
}

const ORDER: HistoryGroupKey[] = ['pinned', 'today', 'yesterday', 'week', 'month', 'older']

/** Local midnight `days` days before `now`. */
function startOfDay(now: number, days: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - days)
  return d.getTime()
}

/** Buckets conversations by `updatedAt` (pinned first), newest first within each group; empty groups are omitted. */
export function groupConversations(conversations: readonly Conversation[], now = Date.now()): HistoryGroup[] {
  const today = startOfDay(now, 0)
  const yesterday = startOfDay(now, 1)
  const week = startOfDay(now, 7)
  const month = startOfDay(now, 30)
  const buckets: Record<HistoryGroupKey, Conversation[]> = { pinned: [], today: [], yesterday: [], week: [], month: [], older: [] }

  for (const c of [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key: HistoryGroupKey = c.pinned
      ? 'pinned'
      : c.updatedAt >= today
        ? 'today'
        : c.updatedAt >= yesterday
          ? 'yesterday'
          : c.updatedAt >= week
            ? 'week'
            : c.updatedAt >= month
              ? 'month'
              : 'older'
    buckets[key].push(c)
  }

  return ORDER.filter((key) => buckets[key].length).map((key) => ({ key, label: LABELS[key], items: buckets[key] }))
}
