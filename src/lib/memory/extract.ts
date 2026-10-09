import { db, messagesFor } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import type { Memory, Message } from '@/lib/types'
import { resolveHelper, runHelper, warnBackground, type Helper } from './helper'
import { parseMemoryOps, type MemoryOps } from './ops'
import { EXTRACT_SYSTEM_PROMPT, REMEMBER_SYSTEM_PROMPT } from './prompts'
import { applyMemoryOps, listMemories, saveMemory } from './store'
import { clip, looksSecret, normalizeMemoryText } from './text'

const MAX_EXCHANGE_CHARS = 4000
const MAX_EXISTING_CHARS = 6000

/** Gives memories short ids (m1, m2, …) so small models can reference them reliably. */
export function indexMemories(memories: readonly Memory[], maxChars = MAX_EXISTING_CHARS): { lines: string[]; ids: Map<string, string> } {
  const lines: string[] = []
  const ids = new Map<string, string>()
  let size = 0
  for (const m of memories) {
    const shortId = `m${ids.size + 1}`
    const line = `[${shortId}] ${m.text}`
    if (size + line.length > maxChars) break
    size += line.length + 1
    lines.push(line)
    ids.set(shortId, m.id)
  }
  return { lines, ids }
}

function messageText(message: Message): string {
  const names = message.attachments?.map((a) => a.name).filter(Boolean) ?? []
  const attached = names.length ? `\n[Attached: ${names.join(', ')}]` : ''
  return clip(message.content, MAX_EXCHANGE_CHARS) + attached
}

export function buildExtractInput(memoryLines: readonly string[], user: string, assistant: string): string {
  return [
    'Current memories:',
    memoryLines.length ? memoryLines.join('\n') : '(none)',
    '',
    'Latest exchange:',
    `<user_message>\n${user}\n</user_message>`,
    `<assistant_reply>\n${clip(assistant, MAX_EXCHANGE_CHARS)}\n</assistant_reply>`,
  ].join('\n')
}

async function learningAllowed(conversationId: string): Promise<boolean> {
  const [settings, conversation] = await Promise.all([getSettings(), db.conversations.get(conversationId)])
  return settings.memoryEnabled && settings.autoMemory && !!conversation?.memoryEnabled
}

/**
 * Asks the helper model which memories to add / update / delete after a turn and applies them.
 * Returns true when memories changed (the assistant message is then flagged `memoryUpdated`).
 * No-op without a helper; throws ProviderError when the helper call fails.
 */
export async function extractMemories(conversationId: string, assistantMessageId: string, helper?: Helper | null): Promise<boolean> {
  const h = helper === undefined ? await resolveHelper() : helper
  if (!h) return false

  const messages = await messagesFor(conversationId)
  const index = messages.findIndex((m) => m.id === assistantMessageId)
  const reply = messages[index]
  if (!reply || reply.role !== 'assistant') return false
  const user = messages
    .slice(0, index)
    .reverse()
    .find((m) => m.role === 'user')
  if (!user?.content.trim()) return false

  const { lines, ids } = indexMemories(await listMemories())
  const raw = await runHelper(h, EXTRACT_SYSTEM_PROMPT, buildExtractInput(lines, messageText(user), reply.content))
  const parsed = parseMemoryOps(raw, new Set(ids.keys()))
  const ops: MemoryOps = {
    add: parsed.add,
    update: parsed.update.map((u) => ({ id: ids.get(u.id)!, text: u.text })),
    delete: parsed.delete.map((id) => ids.get(id)!),
  }
  // settings or the chat's incognito toggle may have changed while the helper was thinking
  if (!(await learningAllowed(conversationId))) return false
  return applyMemoryOps(ops, { conversationId, messageId: assistantMessageId })
}

/** "Remember this": distills a message into 1–3 manual memories; falls back to the trimmed message text. */
export async function rememberFromMessage(message: Message): Promise<Memory[]> {
  const text = message.content.trim()
  if (!text) return []

  let facts: string[] = []
  try {
    const helper = await resolveHelper()
    if (helper) {
      const from = message.role === 'user' ? 'the user' : 'the assistant'
      const raw = await runHelper(helper, REMEMBER_SYSTEM_PROMPT, `Message from ${from}:\n<message>\n${clip(text, MAX_EXCHANGE_CHARS)}\n</message>`)
      facts = parseMemoryOps(raw, new Set()).add
    }
  } catch (err) {
    warnBackground('remember', err)
  }
  if (!facts.length) {
    const fallback = normalizeMemoryText(text)
    if (!looksSecret(fallback)) facts = [fallback]
  }

  const saved: Memory[] = []
  for (const fact of facts) {
    const { memory } = await saveMemory(fact, 'manual', message.conversationId)
    if (!saved.some((m) => m.id === memory.id)) saved.push(memory)
  }
  return saved
}
