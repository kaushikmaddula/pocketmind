import { describe, expect, it } from 'vitest'
import { badgesForResults, computeBadges, type BadgeInput } from '../badges'
import type { SlotResult } from '../types'

const done = (id: string, totalMs?: number, costUsd?: number): BadgeInput => ({ id, status: 'done', totalMs, costUsd })

describe('computeBadges', () => {
  it('marks the fastest and the cheapest finished answers', () => {
    expect(computeBadges([done('a', 3000, 0.01), done('b', 1200, 0.03), done('c', 5000, 0.002)])).toEqual({
      b: ['fastest'],
      c: ['cheapest'],
    })
  })

  it('can give both badges to one answer', () => {
    expect(computeBadges([done('a', 900, 0.001), done('b', 1200, 0.03)])).toEqual({ a: ['fastest', 'cheapest'] })
  })

  it('waits until nothing is streaming', () => {
    expect(computeBadges([done('a', 900, 0.001), { id: 'b', status: 'streaming' }])).toEqual({})
  })

  it('ignores errors and stopped answers, and needs two comparable answers', () => {
    expect(computeBadges([done('a', 900, 0.001), { id: 'b', status: 'error', totalMs: 10 }, { id: 'c', status: 'stopped', totalMs: 5 }])).toEqual({})
  })

  it('skips cost when it is unknown, and skips badges when everyone ties', () => {
    expect(computeBadges([done('a', 900), done('b', 1200, 0.002)])).toEqual({ a: ['fastest'] })
    expect(computeBadges([done('a', 900, 0), done('b', 1200, 0)])).toEqual({ a: ['fastest'] })
  })

  it('shares a badge on a partial tie', () => {
    expect(computeBadges([done('a', 1000, 0), done('b', 2000, 0), done('c', 3000, 0.01)])).toEqual({
      a: ['fastest', 'cheapest'],
      b: ['cheapest'],
    })
  })
})

describe('badgesForResults', () => {
  it('reads timings and cost from store results', () => {
    const r = (status: SlotResult['status'], totalMs: number, costUsd: number): SlotResult => ({
      runId: 'r',
      modelKey: 'm',
      status,
      content: 'x',
      reasoning: '',
      totalMs,
      usage: { costUsd },
    })
    expect(badgesForResults({ s1: r('done', 500, 0.02), s2: r('done', 800, 0.01) })).toEqual({ s1: ['fastest'], s2: ['cheapest'] })
  })
})
