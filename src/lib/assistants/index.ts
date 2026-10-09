// CONTRACT STUB — owned by the Assistants agent. Keep these exported signatures exactly.
import type { Assistant, SavedPrompt } from '../types'

/** Live list: built-ins first, then user assistants by updatedAt desc. */
export function useAssistants(): Assistant[] | undefined {
  throw new Error('not implemented')
}

export async function getAssistant(_id: string): Promise<Assistant | undefined> {
  throw new Error('not implemented')
}

/** Seeds built-in assistants once (idempotent). Called at app start. */
export async function ensureBuiltInAssistants(): Promise<void> {
  throw new Error('not implemented')
}

/** Live list by updatedAt desc. */
export function useSavedPrompts(): SavedPrompt[] | undefined {
  throw new Error('not implemented')
}
