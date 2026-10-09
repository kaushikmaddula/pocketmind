import { describe, expect, it } from 'vitest'
import type { Memory } from '@/lib/types'
import { filterMemories, memoryCountLabel, memoryMeta } from '../filter'

const now = Date.now()
const memories: Memory[] = [
  { id: '1', text: 'Lives in Pune', source: 'auto', createdAt: now, updatedAt: now },
  { id: '2', text: 'Prefers TypeScript over Python', source: 'manual', createdAt: now, updatedAt: now - 3 * 3_600_000 },
]

describe('memory list helpers', () => {
  it('filters by every word, case-insensitively', () => {
    expect(filterMemories(memories, 'python TYPE').map((m) => m.id)).toEqual(['2'])
    expect(filterMemories(memories, '  ')).toHaveLength(2)
    expect(filterMemories(memories, 'mumbai')).toEqual([])
  })

  it('describes the source and age', () => {
    expect(memoryMeta(memories[0]!, now)).toBe('Learned · just now')
    expect(memoryMeta(memories[1]!, now)).toMatch(/^Added by you · /)
  })

  it('pluralizes the count', () => {
    expect(memoryCountLabel(1)).toBe('1 memory')
    expect(memoryCountLabel(12)).toBe('12 memories')
  })
})
