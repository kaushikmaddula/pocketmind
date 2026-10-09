import { db } from '@/lib/db'
import { extractMemories } from '@/lib/memory/extract'
import { resolveHelper, warnBackground } from '@/lib/memory/helper'
import { generateTitle } from '@/lib/memory/title'
import { getSettings } from '@/lib/settings'
import { NEW_CHAT_TITLE } from '@/lib/types'

/** Tail of the per-conversation run queue, so runs for one chat never overlap. */
const queues = new Map<string, Promise<void>>()
/** In-flight runs by `${conversationId}:${assistantMessageId}`, so repeated calls share one run. */
const inflight = new Map<string, Promise<void>>()

async function runAfterTurn(conversationId: string, assistantMessageId: string): Promise<void> {
  try {
    const [conversation, settings] = await Promise.all([db.conversations.get(conversationId), getSettings()])
    if (!conversation) return
    const needsTitle = conversation.title === NEW_CHAT_TITLE
    const learn = settings.memoryEnabled && settings.autoMemory && conversation.memoryEnabled
    if (!needsTitle && !learn) return

    const online = typeof navigator === 'undefined' || navigator.onLine !== false
    const helper = online ? await resolveHelper(settings) : null
    const tasks: Promise<unknown>[] = []
    if (needsTitle) tasks.push(generateTitle(conversationId, helper).catch((err) => warnBackground('title', err)))
    if (learn && helper) {
      tasks.push(extractMemories(conversationId, assistantMessageId, helper).catch((err) => warnBackground('memory', err)))
    }
    await Promise.all(tasks)
  } catch (err) {
    warnBackground('after-turn', err)
  }
}

/**
 * Call (without awaiting) after an assistant message finishes successfully.
 * Generates a title if the conversation is still untitled, and runs auto-memory extraction
 * when enabled globally and for this conversation. Never throws.
 */
export async function onTurnComplete(conversationId: string, assistantMessageId: string): Promise<void> {
  const key = `${conversationId}:${assistantMessageId}`
  const existing = inflight.get(key)
  if (existing) return existing

  const run = (queues.get(conversationId) ?? Promise.resolve())
    .then(() => runAfterTurn(conversationId, assistantMessageId))
    .catch(() => {})
  queues.set(conversationId, run)
  inflight.set(key, run)
  try {
    await run
  } finally {
    inflight.delete(key)
    if (queues.get(conversationId) === run) queues.delete(conversationId)
  }
}
