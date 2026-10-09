import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { updateSettings } from '@/lib/settings'
import type { Memory } from '@/lib/types'
import { buildMemoryPrompt, formatMemoryPrompt, MEMORY_PROMPT_MAX_CHARS } from '../prompt'

function memory(id: string, text: string, updatedAt: number): Memory {
  return { id, text, source: 'manual', createdAt: updatedAt, updatedAt }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

describe('buildMemoryPrompt', () => {
  it('returns null when there are no memories', async () => {
    expect(await buildMemoryPrompt()).toBeNull()
  })

  it('returns null when memory is turned off', async () => {
    await db.memories.add(memory('a', 'Vegetarian', 1))
    await updateSettings({ memoryEnabled: false })
    expect(await buildMemoryPrompt()).toBeNull()
  })

  it('lists memories newest first under the header', async () => {
    await db.memories.bulkAdd([memory('a', 'Vegetarian', 1), memory('b', 'Lives in Pune', 3), memory('c', 'Prefers TypeScript', 2)])
    const prompt = await buildMemoryPrompt()
    expect(prompt).toBe(
      "## What you know about the user\nThese facts come from earlier conversations. Use them naturally when relevant. Don't recite them or mention having memory unless asked.\n- Lives in Pune\n- Prefers TypeScript\n- Vegetarian",
    )
  })
})

describe('formatMemoryPrompt', () => {
  it('caps the block and keeps the newest memories', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ text: `Fact number ${i} ${'x'.repeat(60)}` }))
    const prompt = formatMemoryPrompt(many)!
    expect(prompt.length).toBeLessThanOrEqual(MEMORY_PROMPT_MAX_CHARS)
    expect(prompt).toContain('- Fact number 0 ')
    expect(prompt).not.toContain('- Fact number 199 ')
  })

  it('returns null when nothing fits', () => {
    expect(formatMemoryPrompt([{ text: 'Too long' }], 10)).toBeNull()
  })
})
