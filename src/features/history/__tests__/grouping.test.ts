import { describe, expect, it } from 'vitest'
import type { Conversation } from '@/lib/types'
import { groupConversations } from '../grouping'

const now = new Date(2026, 9, 9, 15, 0).getTime()
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).getTime()

function conv(id: string, updatedAt: number, pinned?: boolean): Conversation {
  return { id, title: id, modelKey: 'm', memoryEnabled: true, pinned, createdAt: updatedAt, updatedAt }
}

describe('groupConversations', () => {
  it('buckets by recency with pinned first', () => {
    const groups = groupConversations(
      [
        conv('older', at(2026, 7, 1)),
        conv('today-early', at(2026, 9, 9, 0)),
        conv('pinned-old', at(2025, 0, 1), true),
        conv('yesterday-late', at(2026, 9, 8, 23)),
        conv('three-days', at(2026, 9, 6)),
        conv('seven-days', at(2026, 9, 2, 0)),
        conv('eight-days', at(2026, 9, 1, 23)),
        conv('today-late', at(2026, 9, 9, 14)),
        conv('thirty-days', at(2026, 8, 9, 0)),
        conv('yesterday-early', at(2026, 9, 8, 0)),
      ],
      now,
    )

    expect(groups.map((g) => [g.label, g.items.map((c) => c.id)])).toEqual([
      ['Pinned', ['pinned-old']],
      ['Today', ['today-late', 'today-early']],
      ['Yesterday', ['yesterday-late', 'yesterday-early']],
      ['Previous 7 days', ['three-days', 'seven-days']],
      ['Previous 30 days', ['eight-days', 'thirty-days']],
      ['Older', ['older']],
    ])
  })

  it('omits empty groups and sorts pinned by recency', () => {
    const groups = groupConversations([conv('a', at(2026, 9, 9, 9), true), conv('b', at(2026, 9, 9, 10), true), conv('c', at(2026, 9, 9, 8))], now)
    expect(groups.map((g) => g.key)).toEqual(['pinned', 'today'])
    expect(groups[0]!.items.map((c) => c.id)).toEqual(['b', 'a'])
  })

  it('treats future timestamps as today and handles no conversations', () => {
    expect(groupConversations([conv('future', now + 60_000)], now)[0]!.key).toBe('today')
    expect(groupConversations([], now)).toEqual([])
  })
})
