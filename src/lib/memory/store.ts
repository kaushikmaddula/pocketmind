import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/lib/db'
import { newId } from '@/lib/id'
import type { Memory } from '@/lib/types'
import { hasOps, type MemoryOps } from './ops'
import { memoryKey, normalizeMemoryText } from './text'

/** All memories, most recently updated first. */
export function listMemories(): Promise<Memory[]> {
  return db.memories.orderBy('updatedAt').reverse().toArray()
}

/** Live memories, `updatedAt` desc. `undefined` while loading. */
export function useMemories(): Memory[] | undefined {
  return useLiveQuery(listMemories, [])
}

export function useMemoryCount(): number | undefined {
  return useLiveQuery(() => db.memories.count(), [])
}

function findDuplicate(memories: Iterable<Memory>, text: string, exceptId?: string): Memory | undefined {
  const key = memoryKey(text)
  for (const m of memories) {
    if (m.id === exceptId) continue
    if (key ? memoryKey(m.text) === key : m.text === text) return m
  }
  return undefined
}

export interface SaveMemoryResult {
  memory: Memory
  /** false when an equivalent memory already existed (it is returned instead) */
  created: boolean
}

export async function saveMemory(text: string, source: Memory['source'], conversationId?: string): Promise<SaveMemoryResult> {
  const clean = normalizeMemoryText(text)
  if (!clean) throw new Error('Memory text is empty')
  return db.transaction('rw', db.memories, async () => {
    const existing = findDuplicate(await db.memories.toArray(), clean)
    if (existing) return { memory: existing, created: false }
    const now = Date.now()
    const memory: Memory = { id: newId(), text: clean, source, conversationId, createdAt: now, updatedAt: now }
    await db.memories.add(memory)
    return { memory, created: true }
  })
}

/** Adds a memory; returns the existing one instead when it would be a (near-)duplicate. */
export async function addMemory(text: string, source: Memory['source'], conversationId?: string): Promise<Memory> {
  return (await saveMemory(text, source, conversationId)).memory
}

export async function updateMemory(id: string, text: string): Promise<Memory | undefined> {
  const clean = normalizeMemoryText(text)
  if (!clean) throw new Error('Memory text is empty')
  return db.transaction('rw', db.memories, async () => {
    const current = await db.memories.get(id)
    if (!current || current.text === clean) return current
    const next: Memory = { ...current, text: clean, updatedAt: Date.now() }
    await db.memories.put(next)
    return next
  })
}

export async function deleteMemory(id: string): Promise<void> {
  await db.memories.delete(id)
}

/** Puts a previously deleted memory back (undo). */
export async function restoreMemory(memory: Memory): Promise<void> {
  await db.memories.put(memory)
}

export async function clearMemories(): Promise<void> {
  await db.memories.clear()
}

/**
 * Applies helper ops (ids must be real memory ids) in one transaction.
 * Marks `messageId` with `memoryUpdated` when anything changed. Returns whether anything changed.
 */
export async function applyMemoryOps(ops: MemoryOps, opts: { conversationId?: string; messageId?: string } = {}): Promise<boolean> {
  if (!hasOps(ops)) return false
  return db.transaction('rw', db.memories, db.messages, async () => {
    const byId = new Map((await db.memories.toArray()).map((m) => [m.id, m]))
    const now = Date.now()
    let changed = false

    for (const id of ops.delete) {
      if (!byId.delete(id)) continue
      await db.memories.delete(id)
      changed = true
    }

    for (const { id, text } of ops.update) {
      const current = byId.get(id)
      if (!current || memoryKey(current.text) === memoryKey(text)) continue
      if (findDuplicate(byId.values(), text, id)) continue
      const next: Memory = { ...current, text, updatedAt: now }
      byId.set(id, next)
      await db.memories.put(next)
      changed = true
    }

    for (const text of ops.add) {
      if (findDuplicate(byId.values(), text)) continue
      const memory: Memory = { id: newId(), text, source: 'auto', conversationId: opts.conversationId, createdAt: now, updatedAt: now }
      byId.set(memory.id, memory)
      await db.memories.add(memory)
      changed = true
    }

    if (changed && opts.messageId) await db.messages.update(opts.messageId, { memoryUpdated: true })
    return changed
  })
}
