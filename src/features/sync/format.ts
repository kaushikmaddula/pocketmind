import { relativeTime } from '@/lib/format'

/** "just now", "5 min ago", "3 h ago", "Yesterday", "Mar 4" */
export function syncedAgo(ms: number, now = Date.now()): string {
  const diff = now - ms
  if (diff < 60_000) return 'just now'
  if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)} min ago`
  const short = relativeTime(ms, now)
  return /^\d+h$/.test(short) ? `${short.slice(0, -1)} h ago` : short
}

/** "820 B", "12 KB", "1.4 MB" */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}
