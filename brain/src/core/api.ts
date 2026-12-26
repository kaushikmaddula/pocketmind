/**
 * Core's public API for other modules (harness, tools, agents, connectors). Modules must use these instead of
 * touching core tables. Signatures are stable; additions are allowed.
 */
import type { Attachment, Conversation, Id, Message, SearchHit } from '../../../shared/protocol'
import type { ContentPart, Db, RunAgentLoop, RunContext } from '../contracts'
import { attachmentToContentWith, getAttachment as getAttachmentImpl, saveAttachment as saveAttachmentImpl } from './attachments'
import * as conv from './conversations'
import { runAgentLoopImpl } from './loop'

/** The generic tool-calling loop (streams to the owner when opts.streamToOwner). */
export const runAgentLoop: RunAgentLoop = (ctx, opts) => runAgentLoopImpl(ctx, opts)

export function getConversation(db: Db, id: Id): Conversation | undefined {
  return conv.getConversation(db, id)
}

export function createConversation(db: Db, init: Partial<Conversation>): Conversation {
  return conv.createConversation(db, init)
}

/** Messages of the conversation's current branch (or the branch ending at `headMessageId`), oldest first. */
export function listMessages(db: Db, conversationId: Id, opts?: { headMessageId?: Id; limit?: number }): Message[] {
  return conv.listMessages(db, conversationId, opts)
}

export function getMessage(db: Db, id: Id): Message | undefined {
  return conv.getMessage(db, id)
}

/** Inserts a message as the new head of its conversation; fills id/createdAt when missing. */
export function appendMessage(db: Db, msg: Omit<Message, 'id' | 'createdAt'> & { id?: Id; createdAt?: number }): Message {
  return conv.appendMessage(db, msg)
}

export function updateMessage(db: Db, id: Id, patch: Partial<Message>): void {
  conv.updateMessage(db, id, patch)
}

/** Keyword (FTS5) search over all messages, best first. */
export function searchMessages(db: Db, q: string, limit?: number, projectId?: string | null): SearchHit[] {
  return conv.searchMessages(db, q, limit, projectId)
}

export function getAttachment(db: Db, id: Id): Attachment | undefined {
  return getAttachmentImpl(db, id)
}

/** Turns an attachment into a model content part (image → data URL, PDF → file part, text → text part). */
export async function attachmentToContent(ctx: RunContext, att: Attachment): Promise<ContentPart> {
  return attachmentToContentWith(ctx.files, att)
}

// ───────────── additions (2026-10-16, brain-core) ─────────────

/** Partial update of a conversation (title, pinned, archived, model, effort, instructions, projectId…). */
export function updateConversation(db: Db, id: Id, patch: Partial<Conversation>): Conversation {
  return conv.updateConversation(db, id, patch)
}

/** Sets a generated title unless the owner renamed the chat. Returns true when it changed (then emit a 'title' event). */
export function setConversationTitle(db: Db, id: Id, title: string): boolean {
  return conv.setAutoTitle(db, id, title)
}

/** Recent conversations, pinned first (same as GET /v1/conversations). */
export function listConversations(db: Db, opts: { projectId?: Id; q?: string; limit?: number } = {}): Conversation[] {
  return conv.listConversations(db, opts).items
}

/** Stores bytes as an attachment (generated images, fetched files) and returns it (url = /v1/attachments/:id). */
export async function saveAttachment(ctx: Pick<RunContext, 'db' | 'files'>, bytes: Uint8Array, mime: string, name: string): Promise<Attachment> {
  return saveAttachmentImpl(ctx.db, ctx.files, bytes, mime, name)
}

export { newId } from './ids'
