// CONTRACT STUB — owned by the Memory agent. Keep these exported signatures exactly.
import type { Memory, Message } from '../types'

/** System-prompt block describing what we know about the user, or null if memory is off / empty. */
export async function buildMemoryPrompt(): Promise<string | null> {
  throw new Error('not implemented')
}

export async function addMemory(_text: string, _source: Memory['source'], _conversationId?: string): Promise<Memory> {
  throw new Error('not implemented')
}

/** "Remember this" on a message: distills it to one or more memories via the helper model (falls back to raw text). */
export async function rememberFromMessage(_message: Message): Promise<Memory[]> {
  throw new Error('not implemented')
}
