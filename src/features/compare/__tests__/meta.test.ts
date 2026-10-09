import { describe, expect, it } from 'vitest'
import { formatDuration, metaItems } from '../meta'

describe('formatDuration', () => {
  it('formats milliseconds for the meta row', () => {
    expect(formatDuration(undefined)).toBe('')
    expect(formatDuration(640)).toBe('640ms')
    expect(formatDuration(4210)).toBe('4.2s')
    expect(formatDuration(9990)).toBe('10s')
    expect(formatDuration(42_000)).toBe('42s')
    expect(formatDuration(95_000)).toBe('1m 35s')
  })
})

describe('metaItems', () => {
  it('lists TTFT, total time, tokens and cost', () => {
    expect(metaItems({ ttftMs: 800, totalMs: 4200, usage: { inputTokens: 200, outputTokens: 1000, costUsd: 0.0012 } }).map((i) => i.text)).toEqual([
      'TTFT 800ms',
      '4.2s total',
      '1.2k tokens',
      '$0.0012',
    ])
  })

  it('omits unknown parts', () => {
    expect(metaItems({ ttftMs: 1500 }).map((i) => i.text)).toEqual(['TTFT 1.5s'])
    expect(metaItems({})).toEqual([])
  })
})
