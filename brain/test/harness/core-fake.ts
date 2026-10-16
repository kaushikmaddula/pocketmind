/** In-memory stand-in for core/api's conversation + message functions (core's real ones land on feat/brain-core). */
import type { Conversation, Id, Message } from '../../../shared/protocol'
import type { Db } from '../../src/contracts'

export const store = {
  conversations: new Map<Id, Conversation>(),
  messages: new Map<Id, Message>(),
  reset() {
    this.conversations.clear()
    this.messages.clear()
  },
}

let seq = 0
const id = (p: string) => `${p}${++seq}`

export const api = {
  getConversation: (_db: Db, cid: Id) => store.conversations.get(cid),
  createConversation: (_db: Db, init: Partial<Conversation>): Conversation => {
    const c: Conversation = { id: id('c'), title: 'New chat', createdAt: Date.now(), updatedAt: Date.now(), ...init }
    store.conversations.set(c.id, c)
    return c
  },
  updateConversation: (_db: Db, cid: Id, patch: Partial<Conversation>) => {
    const c = store.conversations.get(cid)
    if (c) store.conversations.set(cid, { ...c, ...patch })
    return store.conversations.get(cid)
  },
  /** like core: refuses once the owner renamed the chat (marked here with renamed: true) */
  setConversationTitle: (_db: Db, cid: Id, title: string) => {
    const c = store.conversations.get(cid) as (Conversation & { renamed?: boolean }) | undefined
    if (!c || c.renamed) return false
    store.conversations.set(cid, { ...c, title })
    return true
  },
  appendMessage: (_db: Db, m: Omit<Message, 'id' | 'createdAt'> & { id?: Id; createdAt?: number }): Message => {
    const full: Message = { ...m, id: m.id ?? id('m'), createdAt: m.createdAt ?? Date.now() }
    store.messages.set(full.id, full)
    return full
  },
  updateMessage: (_db: Db, mid: Id, patch: Partial<Message>) => {
    const m = store.messages.get(mid)
    if (m) store.messages.set(mid, { ...m, ...patch })
  },
  getMessage: (_db: Db, mid: Id) => store.messages.get(mid),
  listMessages: (_db: Db, cid: Id) => [...store.messages.values()].filter((m) => m.conversationId === cid),
}
