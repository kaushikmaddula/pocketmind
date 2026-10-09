import { formatCost, formatTokens } from '@/lib/format'
import type { Usage } from '@/lib/types'

/** 640 → "640ms", 4210 → "4.2s", 42_000 → "42s", 95_000 → "1m 35s" */
export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || Number.isNaN(ms)) return ''
  const v = Math.max(0, Math.round(ms))
  if (v < 1000) return `${v}ms`
  if (v < 9950) return `${(v / 1000).toFixed(1)}s`
  if (v < 59_500) return `${Math.round(v / 1000)}s`
  const s = Math.round(v / 1000)
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

export interface MetaItem {
  text: string
  /** spelled-out label for screen readers / tooltips */
  title: string
}

/** TTFT · total time · tokens · cost; unknown parts are omitted. */
export function metaItems(r: { ttftMs?: number; totalMs?: number; usage?: Usage }): MetaItem[] {
  const items: MetaItem[] = []
  if (r.ttftMs !== undefined) items.push({ text: `TTFT ${formatDuration(r.ttftMs)}`, title: 'Time to first token' })
  if (r.totalMs !== undefined) items.push({ text: `${formatDuration(r.totalMs)} total`, title: 'Total time' })
  const u = r.usage
  if (u && (u.inputTokens !== undefined || u.outputTokens !== undefined)) {
    const total = (u.inputTokens ?? 0) + (u.outputTokens ?? 0)
    items.push({ text: `${formatTokens(total)} tokens`, title: `${u.inputTokens ?? 0} in · ${u.outputTokens ?? 0} out` })
  }
  const cost = formatCost(u?.costUsd)
  if (cost) items.push({ text: cost, title: 'Cost' })
  return items
}
