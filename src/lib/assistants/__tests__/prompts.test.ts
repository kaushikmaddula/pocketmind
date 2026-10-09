import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import {
  createPrompt,
  deletePrompt,
  ensureStarterPrompts,
  listPrompts,
  STARTER_PROMPTS,
  STARTER_PROMPTS_FLAG,
  titleFromText,
  updatePrompt,
} from '../prompts'

beforeEach(async () => {
  await db.prompts.clear()
  localStorage.clear()
})

describe('starter prompts', () => {
  it('seeds the three starters once, newest-first in shipped order', async () => {
    await ensureStarterPrompts()
    expect((await listPrompts()).map((p) => p.title)).toEqual(["Explain like I'm 5", 'Summarize this', 'Make it shorter'])
    expect(localStorage.getItem(STARTER_PROMPTS_FLAG)).toBe('1')
  })

  it("doesn't bring deleted starters back", async () => {
    await ensureStarterPrompts()
    await deletePrompt(STARTER_PROMPTS[0]!.id)
    await deletePrompt(STARTER_PROMPTS[1]!.id)
    await ensureStarterPrompts()
    expect((await listPrompts()).map((p) => p.id)).toEqual([STARTER_PROMPTS[2]!.id])
  })

  it('never duplicates when called concurrently', async () => {
    await Promise.all([ensureStarterPrompts(), ensureStarterPrompts(), ensureStarterPrompts()])
    expect(await db.prompts.count()).toBe(STARTER_PROMPTS.length)
  })

  it('skips seeding when the flag is already set', async () => {
    localStorage.setItem(STARTER_PROMPTS_FLAG, '1')
    await ensureStarterPrompts()
    expect(await db.prompts.count()).toBe(0)
  })
})

describe('prompt store', () => {
  it('creates, updates and deletes prompts', async () => {
    const p = await createPrompt({ title: '  Fix   grammar ', text: '\n  Fix the grammar:\n\n' })
    expect(p).toMatchObject({ title: 'Fix grammar', text: 'Fix the grammar:\n\n' })

    const same = await updatePrompt(p.id, { title: 'Fix grammar' })
    expect(same).toEqual(p)

    const next = await updatePrompt(p.id, { text: 'Fix spelling:' })
    expect(next).toMatchObject({ title: 'Fix grammar', text: 'Fix spelling:' })

    await deletePrompt(p.id)
    expect(await db.prompts.get(p.id)).toBeUndefined()
    expect(await updatePrompt(p.id, { title: 'x' })).toBeUndefined()
  })

  it('derives a title from the text when left blank and rejects empty text', async () => {
    const p = await createPrompt({ title: ' ', text: 'Rewrite this as a friendly but firm email to my landlord about the broken heater' })
    expect(p.title).toBe('Rewrite this as a friendly but firm…')
    await expect(createPrompt({ title: 'Empty', text: '  \n ' })).rejects.toThrow()
  })

  it('lists newest first', async () => {
    await db.prompts.bulkAdd([
      { id: 'a', title: 'A', text: 'a', createdAt: 1, updatedAt: 1 },
      { id: 'b', title: 'B', text: 'b', createdAt: 2, updatedAt: 3 },
    ])
    expect((await listPrompts()).map((p) => p.id)).toEqual(['b', 'a'])
  })
})

describe('titleFromText', () => {
  it('uses the first line and cuts at a word boundary', () => {
    expect(titleFromText('Short one\nsecond line')).toBe('Short one')
    expect(titleFromText('x'.repeat(50))).toBe(`${'x'.repeat(40)}…`)
  })
})
