import type { Task } from '@shared/protocol'
import type { IconName } from '@/components/icon'

export const TASK_ICON: Record<Task['kind'], IconName> = {
  research: 'magnifyingglass',
  agent: 'person.crop.circle.badge.checkmark',
  schedule: 'clock.arrow.circlepath',
  briefing: 'sun.horizon',
  watch: 'eye',
  review: 'chart.line.uptrend.xyaxis',
}

export const STATUS_LABEL: Record<Task['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Done',
  error: 'Failed',
  cancelled: 'Cancelled',
}

export const isActive = (t: Task) => t.status === 'queued' || t.status === 'running' || t.status === 'waiting'

/** "2 min ago", "3 h ago", "16 Oct" */
export function ago(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  if (d < 7) return `${d} d ago`
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

export function usd(n: number): string {
  if (n === 0) return '$0'
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`
}
