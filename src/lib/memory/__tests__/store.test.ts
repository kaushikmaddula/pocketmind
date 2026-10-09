import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import type { Memory, Message } from '@/lib/types'
import {
  addMemory,
  applyMemoryOps,
  clearMemories,
  deleteMemory,
  listMemories,
  restoreMemory,
  saveMemory,
  updateMemory,
} from '../store'

function memory(id: string, text: string, updatedAt: number): Memory {
  return { id, text, source: 'auto', createdAt: updatedAt, updatedAt }
}

const message: Message = { id: 'a1', conversationId: 'c1', role: 'assistant', content: 'Hi', status: 'done', createdAt: 1 }

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

describe('memory store', () => {
  it('adds normalized memories and skips near-duplicates', async () => {
    const first = await addMemory('  Lives   in Pune ', 'manual', 'c1')
    expect(first).toMatchObject({ text: 'Lives in Pune', source: 'manual', conversationId: 'c1' })

    const again = await saveMemory('lives in pune.', 'auto')
    expect(again.created).toBe(false)
    expect(again.memory.id).toBe(first.id)
    expect(await db.memories.count()).toBe(1)
  })

  it('rejects empty text', async () => {
    await expect(addMemory('   ', 'manual')).rejects.toThrow()
  })

  it('lists newest first and supports update / delete / restore / clear', async () => {
    await db.memories.bulkAdd([memory('x', 'Old', 1), memory('y', 'New', 2)])
    expect((await listMemories()).map((m) => m.id)).toEqual(['y', 'x'])

    const updated = await updateMemory('x', ' Older  fact ')
    expect(updated?.text).toBe('Older fact')
    expect((await listMemories())[0]!.id).toBe('x')

    const removed = (await db.memories.get('y'))!
    await deleteMemory('y')
    expect(await db.memories.get('y')).toBeUndefined()
    await restoreMemory(removed)
    expect(await db.memories.get('y')).toEqual(removed)

    await clearMemories()
    expect(await db.memories.count()).toBe(0)
  })
})

describe('applyMemoryOps', () => {
  it('applies delete, update and add, and flags the message', async () => {
    await db.messages.add(message)
    await db.memories.bulkAdd([memory('a', 'Lives in Goa', 1), memory('b', 'Likes jazz', 2)])

    const changed = await applyMemoryOps(
      { add: ['Has a dog named Bruno'], update: [{ id: 'a', text: 'Lives in Pune' }], delete: ['b'] },
      { conversationId: 'c1', messageId: 'a1' },
    )

    expect(changed).toBe(true)
    const texts = (await listMemories()).map((m) => m.text).sort()
    expect(texts).toEqual(['Has a dog named Bruno', 'Lives in Pune'])
    const added = (await listMemories()).find((m) => m.text === 'Has a dog named Bruno')!
    expect(added).toMatchObject({ source: 'auto', conversationId: 'c1' })
    expect((await db.messages.get('a1'))?.memoryUpdated).toBe(true)
  })

  it('reports no change for duplicates and trivial rewrites', async () => {
    await db.messages.add(message)
    await db.memories.bulkAdd([memory('a', 'Lives in Pune', 1), memory('b', 'Vegetarian', 2)])

    const changed = await applyMemoryOps(
      { add: ['lives in pune!', 'VEGETARIAN'], update: [{ id: 'a', text: 'Lives in Pune.' }, { id: 'b', text: 'Lives in Pune' }], delete: ['zzz'] },
      { messageId: 'a1' },
    )

    expect(changed).toBe(false)
    expect(await db.memories.count()).toBe(2)
    expect((await db.memories.get('b'))?.text).toBe('Vegetarian')
    expect((await db.messages.get('a1'))?.memoryUpdated).toBeUndefined()
  })

  it('does not add the same fact twice in one batch', async () => {
    expect(await applyMemoryOps({ add: ['Plays chess', 'plays chess.'], update: [], delete: [] })).toBe(true)
    expect(await db.memories.count()).toBe(1)
  })

  it('is a no-op for empty ops', async () => {
    expect(await applyMemoryOps({ add: [], update: [], delete: [] }, { messageId: 'a1' })).toBe(false)
  })
})
