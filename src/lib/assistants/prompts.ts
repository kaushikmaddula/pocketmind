import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/lib/db'
import { newId } from '@/lib/id'
import type { SavedPrompt } from '@/lib/types'

export type PromptDraft = Pick<SavedPrompt, 'title' | 'text'>

export const STARTER_PROMPTS_FLAG = 'pocketmind.starterPromptsSeeded'

/** Ends with a blank line so the user can paste or type their text right after picking it. */
export const STARTER_PROMPTS: readonly (PromptDraft & { id: string })[] = [
  {
    id: 'starter-eli5',
    title: "Explain like I'm 5",
    text: "Explain this like I'm 5 years old. Use simple words, short sentences and one everyday analogy:\n\n",
  },
  {
    id: 'starter-summarize',
    title: 'Summarize this',
    text: 'Summarize the text below. Start with a one-sentence TL;DR, then list the key points as short bullets:\n\n',
  },
  {
    id: 'starter-shorter',
    title: 'Make it shorter',
    text: 'Make this about half as long. Keep the meaning, the key details and the tone:\n\n',
  },
]

export function listPrompts(): Promise<SavedPrompt[]> {
  return db.prompts.orderBy('updatedAt').reverse().toArray()
}

export function usePromptList(): SavedPrompt[] | undefined {
  return useLiveQuery(listPrompts, [])
}

const TITLE_FROM_TEXT_CHARS = 40

/** Used when the title is left blank: the first line of the text, shortened. */
export function titleFromText(text: string): string {
  const line = text.trim().split('\n')[0]?.trim().replace(/\s+/g, ' ') ?? ''
  if (line.length <= TITLE_FROM_TEXT_CHARS) return line
  return `${line.slice(0, TITLE_FROM_TEXT_CHARS).replace(/\s+\S*$/, '')}…`
}

function cleanText(text: string): string {
  if (!text.trim()) throw new Error('Prompt text is empty')
  return text.replace(/^\s+/, '')
}

function cleanTitle(title: string, text: string): string {
  return title.trim().replace(/\s+/g, ' ') || titleFromText(text)
}

export async function createPrompt(draft: PromptDraft): Promise<SavedPrompt> {
  const text = cleanText(draft.text)
  const now = Date.now()
  const prompt: SavedPrompt = { id: newId(), title: cleanTitle(draft.title, text), text, createdAt: now, updatedAt: now }
  await db.prompts.add(prompt)
  return prompt
}

export async function updatePrompt(id: string, patch: Partial<PromptDraft>): Promise<SavedPrompt | undefined> {
  return db.transaction('rw', db.prompts, async () => {
    const current = await db.prompts.get(id)
    if (!current) return undefined
    const text = patch.text === undefined ? current.text : cleanText(patch.text)
    const title = patch.title === undefined ? current.title : cleanTitle(patch.title, text)
    if (text === current.text && title === current.title) return current
    const next: SavedPrompt = { ...current, title, text, updatedAt: Date.now() }
    await db.prompts.put(next)
    return next
  })
}

export async function deletePrompt(id: string): Promise<void> {
  await db.prompts.delete(id)
}

function starterPromptsSeeded(): boolean {
  try {
    return localStorage.getItem(STARTER_PROMPTS_FLAG) === '1'
  } catch {
    // no storage: never seed, rather than resurrect deleted prompts on every launch
    return true
  }
}

function markStarterPromptsSeeded(): void {
  try {
    localStorage.setItem(STARTER_PROMPTS_FLAG, '1')
  } catch {
    // worst case (storage full) deleted starters come back on the next launch
  }
}

/** Adds the starter prompts once per device; deleting them later doesn't bring them back. */
export async function ensureStarterPrompts(): Promise<void> {
  if (starterPromptsSeeded()) return
  await db.transaction('rw', db.prompts, async () => {
    const existing = new Set(await db.prompts.toCollection().primaryKeys())
    const now = Date.now()
    const rows: SavedPrompt[] = STARTER_PROMPTS.filter((p) => !existing.has(p.id)).map((p, i) => ({
      ...p,
      createdAt: now - i,
      updatedAt: now - i,
    }))
    if (rows.length) await db.prompts.bulkAdd(rows)
  })
  markStarterPromptsSeeded()
}
