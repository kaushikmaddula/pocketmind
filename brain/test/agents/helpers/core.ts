/**
 * Core API for Node tests (vi.mock target): the REAL agent loop (core/loop.ts, incl. its approval gates) plus an
 * in-memory message store. Must not import src/modules: the mock factory would deadlock on the import cycle.
 */
import type { Db } from '../../../src/contracts'
import type { Message } from '../../../../shared/protocol'
import { runAgentLoopImpl } from '../../../src/core/loop'

export const memMessages: Message[] = []

let idSeq = 0
export const fakeCore = {
  runAgentLoop: runAgentLoopImpl,
  newId: () => `id${(++idSeq).toString().padStart(6, '0')}`,
  appendMessage: (_db: Db, msg: Omit<Message, 'id' | 'createdAt'> & { id?: string; createdAt?: number }): Message => {
    const m = { ...msg, id: msg.id ?? `msg-${++idSeq}`, createdAt: msg.createdAt ?? Date.now() } as Message
    memMessages.push(m)
    return m
  },
  getConversation: (_db: Db, id: string) => (id ? { id, title: 'x', createdAt: 0, updatedAt: 0 } : undefined),
  createConversation: (_db: Db, init: { title?: string }) => ({ id: `conv-${++idSeq}`, title: init.title ?? '', createdAt: 0, updatedAt: 0 }),
  listMessages: (_db: Db, conversationId: string) => memMessages.filter((m) => m.conversationId === conversationId),
  getMessage: () => undefined,
  updateMessage: () => {},
  searchMessages: () => [],
  getAttachment: () => undefined,
  attachmentToContent: async () => ({ type: 'text' as const, text: '(attachment)' }),
}

