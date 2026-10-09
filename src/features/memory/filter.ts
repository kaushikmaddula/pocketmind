import { relativeTime } from '@/lib/format'
import type { Memory } from '@/lib/types'

/** Show a search field once the list gets longer than this. */
export const MEMORY_SEARCH_THRESHOLD = 8

export function filterMemories(memories: readonly Memory[], query: string): Memory[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...memories]
  return memories.filter((m) => {
    const text = m.text.toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

/** "Learned · 3h" / "Added by you · Yesterday" */
export function memoryMeta(memory: Memory, now = Date.now()): string {
  return `${memory.source === 'auto' ? 'Learned' : 'Added by you'} · ${relativeTime(memory.updatedAt, now)}`
}

export function memoryCountLabel(n: number): string {
  return n === 1 ? '1 memory' : `${n} memories`
}
