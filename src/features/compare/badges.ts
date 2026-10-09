import type { ResultStatus, SlotResult } from './types'

export type Badge = 'fastest' | 'cheapest'

export interface BadgeInput {
  id: string
  status: ResultStatus
  totalMs?: number
  costUsd?: number
}

function winners(candidates: { id: string; value: number }[]): string[] {
  if (candidates.length < 2) return []
  const min = Math.min(...candidates.map((c) => c.value))
  const best = candidates.filter((c) => c.value === min)
  return best.length === candidates.length ? [] : best.map((c) => c.id)
}

/**
 * Fastest (total time) and cheapest (cost) among finished answers, once nothing is streaming.
 * A badge needs at least two comparable answers and is skipped when they all tie.
 */
export function computeBadges(results: BadgeInput[]): Record<string, Badge[]> {
  if (results.some((r) => r.status === 'streaming')) return {}
  const done = results.filter((r) => r.status === 'done')
  const out: Record<string, Badge[]> = {}
  const award = (ids: string[], badge: Badge) => {
    for (const id of ids) (out[id] ??= []).push(badge)
  }
  award(
    winners(done.flatMap((r) => (r.totalMs !== undefined ? [{ id: r.id, value: r.totalMs }] : []))),
    'fastest',
  )
  award(
    winners(done.flatMap((r) => (r.costUsd !== undefined ? [{ id: r.id, value: r.costUsd }] : []))),
    'cheapest',
  )
  return out
}

/** Badges for the results map kept in the compare store (keyed by slot id). */
export function badgesForResults(results: Record<string, SlotResult>): Record<string, Badge[]> {
  return computeBadges(
    Object.entries(results).map(([id, r]) => ({ id, status: r.status, totalMs: r.totalMs, costUsd: r.usage?.costUsd })),
  )
}
