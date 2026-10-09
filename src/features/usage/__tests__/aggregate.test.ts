import { describe, expect, it } from 'vitest'
import type { Message } from '@/lib/types'
import {
  aggregateUsage,
  dayKey,
  modelIdOfKey,
  providerOfKey,
  rangeStart,
  toUsageRecord,
  type UsageRecord,
} from '../aggregate'
import { formatShare } from '../text'

// local-time noon on Oct 9, 2026
const NOW = new Date(2026, 9, 9, 12, 0).getTime()
const at = (month: number, day: number, hour = 12, minute = 0) => new Date(2026, month, day, hour, minute).getTime()

const rec = (createdAt: number, modelKey: string | undefined, costUsd?: number, inputTokens = 100, outputTokens = 50): UsageRecord => ({
  createdAt,
  modelKey,
  usage: { costUsd, inputTokens, outputTokens },
})

describe('toUsageRecord', () => {
  const base: Message = { id: 'm', conversationId: 'c', role: 'assistant', content: '', status: 'done', createdAt: 5 }
  it('keeps only assistant messages with usage', () => {
    expect(toUsageRecord(base)).toBeNull()
    expect(toUsageRecord({ ...base, role: 'user', usage: { inputTokens: 3 } })).toBeNull()
    expect(toUsageRecord({ ...base, modelKey: 'openai:gpt-5', usage: { costUsd: 0.1 } })).toEqual({
      createdAt: 5,
      modelKey: 'openai:gpt-5',
      usage: { costUsd: 0.1 },
    })
  })
})

describe('key helpers', () => {
  it('splits provider and model id on the first colon', () => {
    expect(providerOfKey('openrouter:openai/gpt-4o:free')).toBe('openrouter')
    expect(modelIdOfKey('openrouter:openai/gpt-4o:free')).toBe('openai/gpt-4o:free')
    expect(providerOfKey('mystery:model')).toBe('unknown')
    expect(providerOfKey(undefined)).toBe('unknown')
    expect(modelIdOfKey('bare')).toBe('bare')
  })

  it('uses local days', () => {
    expect(dayKey(at(9, 9, 0, 5))).toBe('2026-10-09')
    expect(dayKey(at(9, 9, 23, 55))).toBe('2026-10-09')
    expect(rangeStart('7d', NOW)).toBe(new Date(2026, 9, 3).getTime())
    expect(rangeStart('30d', NOW)).toBe(new Date(2026, 8, 10).getTime())
    expect(rangeStart('all', NOW)).toBeUndefined()
  })
})

describe('aggregateUsage', () => {
  const records = [
    rec(at(9, 9, 0, 30), 'openai:gpt-5', 0.2, 1000, 500),
    rec(at(9, 9, 23, 30), 'openai:gpt-5', 0.1),
    rec(at(9, 3, 0, 1), 'openrouter:anthropic/claude-sonnet-4.5', 0.3),
    rec(at(9, 2, 23, 59), 'xai:grok-4', 5), // just outside 7 days
    rec(at(9, 5), undefined, undefined, 10, 0),
  ]

  it('totals only what falls in range', () => {
    const s = aggregateUsage(records, '7d', NOW)
    expect(s.totals.messages).toBe(4)
    expect(s.totals.costUsd).toBeCloseTo(0.6)
    expect(s.totals.inputTokens).toBe(1000 + 100 + 100 + 10)
    expect(s.totals.outputTokens).toBe(500 + 50 + 50)
  })

  it('makes one bucket per local day, including empty days', () => {
    const s = aggregateUsage(records, '7d', NOW)
    expect(s.bucketSize).toBe('day')
    expect(s.buckets.map((b) => b.key)).toEqual(['2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'])
    const today = s.buckets.at(-1)!
    expect(today.messages).toBe(2)
    expect(today.costUsd).toBeCloseTo(0.3)
    expect(s.buckets[0]!.costUsd).toBeCloseTo(0.3)
    expect(s.buckets[2]!.messages).toBe(1)
    expect(s.buckets[1]!.messages).toBe(0)
    expect(aggregateUsage(records, '30d', NOW).buckets).toHaveLength(30)
  })

  it('breaks down by model and provider, most expensive first, with shares', () => {
    const s = aggregateUsage(records, '7d', NOW)
    expect(s.models.map((m) => m.key)).toEqual(['openai:gpt-5', 'openrouter:anthropic/claude-sonnet-4.5', 'unknown'])
    expect(s.models[0]!.share).toBeCloseTo(0.5)
    expect(s.models[0]!.messages).toBe(2)
    expect(s.models[2]!.share).toBe(0)
    expect(s.providers.map((p) => p.key)).toEqual(['openai', 'openrouter', 'unknown'])
    expect(s.providers.reduce((sum, p) => sum + p.share, 0)).toBeCloseTo(1)
  })

  it('shares by message count when nothing cost anything', () => {
    const s = aggregateUsage([rec(NOW, 'openrouter:a:free', 0), rec(NOW, 'openrouter:a:free', 0), rec(NOW, 'openai:b')], '7d', NOW)
    expect(s.totals.costUsd).toBe(0)
    expect(s.models[0]!.key).toBe('openrouter:a:free')
    expect(s.models[0]!.share).toBeCloseTo(2 / 3)
  })

  it('ignores negative / non-finite numbers', () => {
    const s = aggregateUsage([{ createdAt: NOW, modelKey: 'openai:x', usage: { costUsd: Number.NaN, inputTokens: -5 } }], 'all', NOW)
    expect(s.totals).toEqual({ costUsd: 0, messages: 1, inputTokens: 0, outputTokens: 0 })
  })

  it('"All" spans from the first record (at least a week) and switches to months for long histories', () => {
    const short = aggregateUsage(records, 'all', NOW)
    expect(short.bucketSize).toBe('day')
    expect(short.buckets[0]!.key).toBe('2026-10-02')
    expect(short.totals.messages).toBe(5)

    expect(aggregateUsage([rec(NOW, 'openai:x', 1)], 'all', NOW).buckets).toHaveLength(7)

    const long = aggregateUsage([rec(at(0, 15), 'openai:x', 1), rec(NOW, 'openai:x', 2)], 'all', NOW)
    expect(long.bucketSize).toBe('month')
    expect(long.buckets.map((b) => b.key)).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10',
    ])
    expect(long.buckets[0]!.costUsd).toBe(1)
    expect(long.buckets.at(-1)!.costUsd).toBe(2)
  })

  it('is empty-safe', () => {
    const s = aggregateUsage([], '30d', NOW)
    expect(s.totals.messages).toBe(0)
    expect(s.models).toEqual([])
    expect(s.buckets.every((b) => b.messages === 0)).toBe(true)
  })
})

describe('formatShare', () => {
  it('rounds and flags tiny shares', () => {
    expect(formatShare(0)).toBe('0%')
    expect(formatShare(0.004)).toBe('<1%')
    expect(formatShare(0.456)).toBe('46%')
    expect(formatShare(1)).toBe('100%')
  })
})
