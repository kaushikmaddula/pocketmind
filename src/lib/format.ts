import type { ModelInfo, ModelPricing } from './types'

/** "$0.0012", "$0.42", "<$0.0001" */
export function formatCost(usd: number | undefined): string {
  if (usd === undefined || Number.isNaN(usd)) return ''
  if (usd === 0) return '$0'
  if (usd < 0.0001) return '<$0.0001'
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  if (usd < 1) return `$${usd.toFixed(3)}`
  return `$${usd.toFixed(2)}`
}

/** 950 → "950", 1234 → "1.2k", 1_200_000 → "1.2M" */
export function formatTokens(n: number | undefined): string {
  if (n === undefined) return ''
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** 128000 → "128K", 1048576 → "1M" */
export function formatContext(n: number | undefined): string {
  if (!n) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1).replace(/\.0$/, '')}M`
  return `${Math.round(n / 1000)}K`
}

/** "$3 / $15" per 1M tokens, "Free", "$0.04 / image", or "" when unknown */
export function formatPricing(pricing: ModelPricing | undefined, model?: Pick<ModelInfo, 'free' | 'kind'>): string {
  if (model?.free) return 'Free'
  if (!pricing) return ''
  if (model?.kind === 'image' && pricing.perImage !== undefined) return `${formatPrice(pricing.perImage)} / image`
  const { inputPerMTok: i, outputPerMTok: o } = pricing
  if (i === undefined && o === undefined) return ''
  if (i === 0 && o === 0) return 'Free'
  return `${formatPrice(i)} / ${formatPrice(o)}`
}

function formatPrice(n: number | undefined): string {
  if (n === undefined) return '?'
  if (n === 0) return '$0'
  if (n < 0.1) return `$${n.toFixed(3).replace(/0+$/, '')}`
  return `$${Number(n.toFixed(2))}`
}

/** "just now", "5m", "3h", "Yesterday", "Mon", "Mar 4", "Mar 4, 2025" */
export function relativeTime(ms: number, now = Date.now()): string {
  const diff = now - ms
  const min = 60_000
  const hour = 60 * min
  const day = 24 * hour
  if (diff < min) return 'just now'
  if (diff < hour) return `${Math.floor(diff / min)}m`
  if (diff < day && new Date(ms).getDate() === new Date(now).getDate()) return `${Math.floor(diff / hour)}h`
  const d = new Date(ms)
  const yesterday = new Date(now - day)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  if (diff < 7 * day) return d.toLocaleDateString(undefined, { weekday: 'short' })
  if (d.getFullYear() === new Date(now).getFullYear()) return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

/** "sk-or-v1-…a1b2" */
export function maskKey(key: string): string {
  if (key.length <= 12) return '••••'
  return `${key.slice(0, 8)}…${key.slice(-4)}`
}
