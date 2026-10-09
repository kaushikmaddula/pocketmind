import Dexie, { type EntityTable } from 'dexie'
import type { Assistant, Conversation, Memory, Message, ModelInfo, SavedPrompt, Settings } from './types'

export interface SettingsRow extends Settings {
  id: 'settings'
}

export interface CatalogMeta {
  id: 'catalog'
  /** ms epoch of last successful refresh */
  fetchedAt: number
  /** fingerprint of configured providers, to invalidate when keys change */
  keysFingerprint: string
}

export class PocketMindDB extends Dexie {
  conversations!: EntityTable<Conversation, 'id'>
  messages!: EntityTable<Message, 'id'>
  memories!: EntityTable<Memory, 'id'>
  models!: EntityTable<ModelInfo, 'key'>
  settings!: EntityTable<SettingsRow, 'id'>
  meta!: EntityTable<CatalogMeta, 'id'>
  assistants!: EntityTable<Assistant, 'id'>
  prompts!: EntityTable<SavedPrompt, 'id'>

  constructor() {
    super('pocketmind')
    this.version(1).stores({
      conversations: 'id, updatedAt, pinned',
      messages: 'id, conversationId, [conversationId+createdAt]',
      memories: 'id, updatedAt',
      models: 'key, provider',
      settings: 'id',
      meta: 'id',
    })
    this.version(2).stores({
      assistants: 'id, updatedAt',
      prompts: 'id, updatedAt',
    })
  }
}

export const db = new PocketMindDB()

export function messagesFor(conversationId: string): Promise<Message[]> {
  return db.messages
    .where('[conversationId+createdAt]')
    .between([conversationId, Dexie.minKey], [conversationId, Dexie.maxKey])
    .toArray()
}

export async function deleteConversation(id: string): Promise<void> {
  await db.transaction('rw', db.conversations, db.messages, async () => {
    await db.messages.where('conversationId').equals(id).delete()
    await db.conversations.delete(id)
  })
}
