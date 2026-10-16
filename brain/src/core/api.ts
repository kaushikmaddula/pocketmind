/**
 * Core's public API for other modules (harness, tools, agents, connectors). STUB bodies — the brain-core agent
 * implements them in place, keeping these exact signatures. Modules must use these instead of touching core tables.
 */
import type { Attachment, Conversation, Id, Message, SearchHit } from '../../../shared/protocol'
import type { ContentPart, Db, RunAgentLoop, RunContext } from '../contracts'

const todo = (name: string): never => {
  throw new Error(`core.${name}: not implemented yet`)
}

/** The generic tool-calling loop (streams to the owner when opts.streamToOwner). */
export const runAgentLoop: RunAgentLoop = async () => todo('runAgentLoop')

export function getConversation(_db: Db, _id: Id): Conversation | undefined {
  return todo('getConversation')
}

export function createConversation(_db: Db, _init: Partial<Conversation>): Conversation {
  return todo('createConversation')
}

/** Messages of the conversation's current branch (or the branch ending at `headMessageId`), oldest first. */
export function listMessages(_db: Db, _conversationId: Id, _opts?: { headMessageId?: Id; limit?: number }): Message[] {
  return todo('listMessages')
}

export function getMessage(_db: Db, _id: Id): Message | undefined {
  return todo('getMessage')
}

/** Inserts a message as the new head of its conversation; fills id/createdAt when missing. */
export function appendMessage(_db: Db, _msg: Omit<Message, 'id' | 'createdAt'> & { id?: Id; createdAt?: number }): Message {
  return todo('appendMessage')
}

export function updateMessage(_db: Db, _id: Id, _patch: Partial<Message>): void {
  todo('updateMessage')
}

/** Keyword (FTS5) search over all messages, best first. */
export function searchMessages(_db: Db, _q: string, _limit?: number): SearchHit[] {
  return todo('searchMessages')
}

export function getAttachment(_db: Db, _id: Id): Attachment | undefined {
  return todo('getAttachment')
}

/** Turns an attachment into a model content part (image → data URL, PDF → file part, text → text part). */
export async function attachmentToContent(_ctx: RunContext, _att: Attachment): Promise<ContentPart> {
  return todo('attachmentToContent')
}

/** New random id (URL-safe, sortable by time). */
export function newId(): Id {
  return `${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
}
