import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { upsertBuiltInAssistants } from '../builtins'
import { copyName, createAssistant, deleteAssistant, duplicateAssistant, isDraftChanged, toDraft, updateAssistant } from '../store'

beforeEach(async () => {
  await db.assistants.clear()
})

describe('assistant store', () => {
  it('creates normalized assistants', async () => {
    const a = await createAssistant({ name: '  Travel   planner ', emoji: '✈️✈️', instructions: '  Plan trips.  ', modelKey: '', memoryEnabled: false })
    expect(a).toMatchObject({ name: 'Travel planner', emoji: '✈️', instructions: 'Plan trips.', memoryEnabled: false, webSearch: false })
    expect(a.modelKey).toBeUndefined()
    expect(a.builtIn).toBeUndefined()
    expect(await db.assistants.get(a.id)).toEqual(a)
  })

  it('falls back to the default emoji and rejects empty names', async () => {
    expect((await createAssistant({ name: 'X', emoji: ' ', instructions: '', memoryEnabled: true })).emoji).toBe('🤖')
    await expect(createAssistant({ name: '   ', emoji: '🤖', instructions: '', memoryEnabled: true })).rejects.toThrow()
  })

  it('updates user assistants and can clear the model', async () => {
    const a = await createAssistant({ name: 'A', emoji: '🤖', instructions: 'x', modelKey: 'openai:gpt', memoryEnabled: true })
    const next = await updateAssistant(a.id, { name: 'B', modelKey: undefined, webSearch: true })
    expect(next).toMatchObject({ name: 'B', webSearch: true, instructions: 'x' })
    expect(next!.modelKey).toBeUndefined()
    expect(next!.updatedAt).toBeGreaterThanOrEqual(a.updatedAt)
    expect(await updateAssistant('missing', { name: 'C' })).toBeUndefined()
  })

  it('treats built-ins as read-only', async () => {
    await upsertBuiltInAssistants()
    await expect(updateAssistant('builtin-coder', { name: 'Hacked' })).rejects.toThrow(/read-only/)
    await expect(deleteAssistant('builtin-coder')).rejects.toThrow(/read-only/)
    expect((await db.assistants.get('builtin-coder'))?.name).toBe('Coder')
  })

  it('deletes user assistants', async () => {
    const a = await createAssistant({ name: 'A', emoji: '🤖', instructions: '', memoryEnabled: true })
    await deleteAssistant(a.id)
    expect(await db.assistants.get(a.id)).toBeUndefined()
  })

  it('duplicates a built-in into an editable copy with a unique name', async () => {
    await upsertBuiltInAssistants()
    const coder = (await db.assistants.get('builtin-coder'))!

    const first = await duplicateAssistant('builtin-coder')
    expect(first.id).not.toBe(coder.id)
    expect(first).toMatchObject({ name: 'Coder (copy)', emoji: coder.emoji, instructions: coder.instructions, memoryEnabled: coder.memoryEnabled })
    expect(first.builtIn).toBeUndefined()

    const second = await duplicateAssistant(first.id)
    expect(second.name).toBe('Coder (copy 2)')

    const edited = await updateAssistant(first.id, { instructions: 'Only Rust.' })
    expect(edited?.instructions).toBe('Only Rust.')
    expect((await db.assistants.get('builtin-coder'))?.instructions).toBe(coder.instructions)
  })

  it('rejects duplicating a missing assistant', async () => {
    await expect(duplicateAssistant('nope')).rejects.toThrow()
  })
})

describe('helpers', () => {
  it('copyName strips existing copy suffixes', () => {
    expect(copyName('Tutor', new Set())).toBe('Tutor (copy)')
    expect(copyName('Tutor (copy)', new Set(['Tutor (copy)']))).toBe('Tutor (copy 2)')
    expect(copyName('Tutor (copy 2)', new Set(['Tutor (copy)', 'Tutor (copy 2)']))).toBe('Tutor (copy 3)')
  })

  it('isDraftChanged ignores whitespace-only edits', async () => {
    const a = await createAssistant({ name: 'A', emoji: '🤖', instructions: 'Hi', memoryEnabled: true })
    expect(isDraftChanged(a, toDraft(a))).toBe(false)
    expect(isDraftChanged(a, { ...toDraft(a), name: ' A ', instructions: 'Hi\n' })).toBe(false)
    expect(isDraftChanged(a, { ...toDraft(a), memoryEnabled: false })).toBe(true)
    expect(isDraftChanged(a, { ...toDraft(a), modelKey: 'openai:gpt' })).toBe(true)
  })
})
