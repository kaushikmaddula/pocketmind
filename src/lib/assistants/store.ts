import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/lib/db'
import { newId } from '@/lib/id'
import type { Assistant } from '@/lib/types'
import { BUILT_IN_IDS } from './builtins'
import { DEFAULT_EMOJI, firstGrapheme } from './emoji'

/** The user-editable fields of an assistant. */
export interface AssistantDraft {
  name: string
  emoji: string
  instructions: string
  /** undefined = use the default model */
  modelKey?: string
  memoryEnabled: boolean
  webSearch?: boolean
}

export const NEW_ASSISTANT: AssistantDraft = {
  name: '',
  emoji: DEFAULT_EMOJI,
  instructions: '',
  memoryEnabled: true,
  webSearch: false,
}

export function toDraft(assistant: Assistant | undefined): AssistantDraft {
  if (!assistant) return { ...NEW_ASSISTANT }
  const { name, emoji, instructions, modelKey, memoryEnabled, webSearch } = assistant
  return { name, emoji, instructions, modelKey, memoryEnabled, webSearch: !!webSearch }
}

function builtInRank(a: Assistant): number {
  const i = BUILT_IN_IDS.indexOf(a.id)
  return i < 0 ? BUILT_IN_IDS.length : i
}

/** Built-ins first (in shipped order), then user assistants by updatedAt desc. */
export function sortAssistants(list: readonly Assistant[]): Assistant[] {
  return [...list].sort((a, b) => {
    if (!!a.builtIn !== !!b.builtIn) return a.builtIn ? -1 : 1
    if (a.builtIn) return builtInRank(a) - builtInRank(b)
    return b.updatedAt - a.updatedAt
  })
}

export async function listAssistants(): Promise<Assistant[]> {
  return sortAssistants(await db.assistants.toArray())
}

export function useAssistantList(): Assistant[] | undefined {
  return useLiveQuery(listAssistants, [])
}

export function getAssistantById(id: string): Promise<Assistant | undefined> {
  return db.assistants.get(id)
}

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ')
}

function clean(patch: Partial<AssistantDraft>): Partial<AssistantDraft> {
  const out: Partial<AssistantDraft> = {}
  if (patch.name !== undefined) out.name = normalizeName(patch.name)
  if (patch.emoji !== undefined) out.emoji = firstGrapheme(patch.emoji) || DEFAULT_EMOJI
  if (patch.instructions !== undefined) out.instructions = patch.instructions.trim()
  if ('modelKey' in patch) out.modelKey = patch.modelKey || undefined
  if (patch.memoryEnabled !== undefined) out.memoryEnabled = patch.memoryEnabled
  if ('webSearch' in patch) out.webSearch = !!patch.webSearch
  return out
}

const DRAFT_KEYS = ['name', 'emoji', 'instructions', 'modelKey', 'memoryEnabled', 'webSearch'] as const

function cleanFull(draft: AssistantDraft): Partial<AssistantDraft> {
  return clean({ modelKey: undefined, ...NEW_ASSISTANT, ...draft })
}

/** Whether saving `draft` would change `assistant` (compares normalized values). */
export function isDraftChanged(assistant: Assistant | undefined, draft: AssistantDraft): boolean {
  const a = cleanFull(toDraft(assistant))
  const b = cleanFull(draft)
  return DRAFT_KEYS.some((k) => a[k] !== b[k])
}

function readOnly(): Error {
  return new Error('Built-in assistants are read-only')
}

export async function createAssistant(draft: AssistantDraft): Promise<Assistant> {
  const fields = cleanFull(draft) as AssistantDraft
  if (!fields.name) throw new Error('Assistant name is empty')
  const now = Date.now()
  const assistant: Assistant = { ...fields, id: newId(), createdAt: now, updatedAt: now }
  await db.assistants.add(assistant)
  return assistant
}

export async function updateAssistant(id: string, patch: Partial<AssistantDraft>): Promise<Assistant | undefined> {
  const fields = clean(patch)
  if (fields.name === '') throw new Error('Assistant name is empty')
  return db.transaction('rw', db.assistants, async () => {
    const current = await db.assistants.get(id)
    if (!current) return undefined
    if (current.builtIn) throw readOnly()
    const next: Assistant = { ...current, ...fields, updatedAt: Date.now() }
    await db.assistants.put(next)
    return next
  })
}

export async function deleteAssistant(id: string): Promise<void> {
  await db.transaction('rw', db.assistants, async () => {
    const current = await db.assistants.get(id)
    if (current?.builtIn) throw readOnly()
    await db.assistants.delete(id)
  })
}

const COPY_SUFFIX = / \(copy(?: \d+)?\)$/

/** "Coder" → "Coder (copy)", then "Coder (copy 2)", … */
export function copyName(name: string, taken: ReadonlySet<string>): string {
  const base = name.replace(COPY_SUFFIX, '')
  for (let n = 1; ; n++) {
    const candidate = `${base} (copy${n === 1 ? '' : ` ${n}`})`
    if (!taken.has(candidate)) return candidate
  }
}

/** Creates an editable (non-built-in) copy. */
export async function duplicateAssistant(id: string): Promise<Assistant> {
  return db.transaction('rw', db.assistants, async () => {
    const source = await db.assistants.get(id)
    if (!source) throw new Error('Assistant not found')
    const taken = new Set((await db.assistants.toArray()).map((a) => a.name))
    const now = Date.now()
    const copy: Assistant = { ...toDraft(source), name: copyName(source.name, taken), id: newId(), createdAt: now, updatedAt: now }
    await db.assistants.add(copy)
    return copy
  })
}
