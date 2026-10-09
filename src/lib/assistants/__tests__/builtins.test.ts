import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import type { Assistant } from '@/lib/types'
import { BUILT_IN_ASSISTANTS, BUILT_IN_PREFIX, upsertBuiltInAssistants } from '../builtins'
import { ensureBuiltInAssistants, listAssistants } from '../index'

function userAssistant(id: string, updatedAt: number): Assistant {
  return { id, name: id, emoji: '🤖', instructions: 'Be nice.', memoryEnabled: true, createdAt: updatedAt, updatedAt }
}

beforeEach(async () => {
  await Promise.all([db.assistants.clear(), db.prompts.clear()])
  localStorage.clear()
})

describe('built-in assistants', () => {
  it('ships six specific personas with stable builtin-* ids', () => {
    expect(BUILT_IN_ASSISTANTS.map((a) => a.name)).toEqual(['Coder', 'Translator', 'Editor', 'Tutor', 'Brainstormer', 'Summarizer'])
    for (const a of BUILT_IN_ASSISTANTS) {
      expect(a.id.startsWith(BUILT_IN_PREFIX)).toBe(true)
      const lines = a.instructions.split('\n').length
      expect(lines).toBeGreaterThanOrEqual(4)
      expect(lines).toBeLessThanOrEqual(8)
    }
  })

  it('seeds idempotently, even when called concurrently', async () => {
    await ensureBuiltInAssistants()
    await Promise.all([ensureBuiltInAssistants(), ensureBuiltInAssistants()])
    const rows = await db.assistants.toArray()
    expect(rows).toHaveLength(BUILT_IN_ASSISTANTS.length)
    expect(rows.every((a) => a.builtIn)).toBe(true)
  })

  it('leaves unchanged built-ins alone', async () => {
    await upsertBuiltInAssistants()
    const before = await db.assistants.get('builtin-coder')
    await upsertBuiltInAssistants()
    expect(await db.assistants.get('builtin-coder')).toEqual(before)
  })

  it('rewrites outdated built-ins, drops retired ones and keeps user assistants', async () => {
    await upsertBuiltInAssistants()
    const original = (await db.assistants.get('builtin-editor'))!
    await db.assistants.update('builtin-editor', { instructions: 'old text', name: 'Old editor', modelKey: 'openai:x' })
    await db.assistants.put({ ...original, id: 'builtin-retired', name: 'Retired' })
    await db.assistants.add(userAssistant('mine', 5))

    await upsertBuiltInAssistants()

    const editor = (await db.assistants.get('builtin-editor'))!
    expect(editor).toMatchObject({ name: 'Editor', instructions: original.instructions, builtIn: true, createdAt: original.createdAt })
    expect(editor.modelKey).toBeUndefined()
    expect(await db.assistants.get('builtin-retired')).toBeUndefined()
    expect(await db.assistants.get('mine')).toBeDefined()
    expect(await db.assistants.count()).toBe(BUILT_IN_ASSISTANTS.length + 1)
  })

  it('lists built-ins first in shipped order, then user assistants newest first', async () => {
    await upsertBuiltInAssistants()
    await db.assistants.bulkAdd([userAssistant('older', 1), userAssistant('newer', 2)])
    const ids = (await listAssistants()).map((a) => a.id)
    expect(ids).toEqual([...BUILT_IN_ASSISTANTS.map((a) => a.id), 'newer', 'older'])
  })
})
