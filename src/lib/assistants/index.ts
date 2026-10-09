// CONTRACT — owned by the Assistants agent. Keep these exported signatures exactly.
import type { Assistant, SavedPrompt } from '../types'
import { upsertBuiltInAssistants } from './builtins'
import { ensureStarterPrompts, usePromptList } from './prompts'
import { getAssistantById, useAssistantList } from './store'

export { BUILT_IN_ASSISTANTS, BUILT_IN_PREFIX } from './builtins'
export { DEFAULT_EMOJI, firstGrapheme, pickEmoji } from './emoji'
export {
  createAssistant,
  deleteAssistant,
  duplicateAssistant,
  isDraftChanged,
  listAssistants,
  NEW_ASSISTANT,
  toDraft,
  updateAssistant,
  type AssistantDraft,
} from './store'
export {
  createPrompt,
  deletePrompt,
  ensureStarterPrompts,
  listPrompts,
  STARTER_PROMPTS,
  updatePrompt,
  type PromptDraft,
} from './prompts'
export { searchPrompts } from './search'

/** Live list: built-ins first, then user assistants by updatedAt desc. */
export function useAssistants(): Assistant[] | undefined {
  return useAssistantList()
}

export async function getAssistant(id: string): Promise<Assistant | undefined> {
  return getAssistantById(id)
}

/** Seeds built-in assistants once (idempotent) and the starter prompts once per device. Called at app start. */
export async function ensureBuiltInAssistants(): Promise<void> {
  await Promise.all([upsertBuiltInAssistants(), ensureStarterPrompts()])
}

/** Live list by updatedAt desc. */
export function useSavedPrompts(): SavedPrompt[] | undefined {
  return usePromptList()
}
