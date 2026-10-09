import { db } from '@/lib/db'
import type { Conversation } from '@/lib/types'

/** "…text around the match…", whitespace collapsed. */
export function snippetAround(text: string, index: number, matchLength: number, radius = 36): string {
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + matchLength + radius * 2)
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`
}

/** conversationId → snippet of the first message whose content contains `query` (case-insensitive). */
export async function searchMessages(query: string): Promise<Map<string, string>> {
  const needle = query.trim().toLowerCase()
  const found = new Map<string, string>()
  if (!needle) return found
  await db.messages.each((m) => {
    if (found.has(m.conversationId) || !m.content) return
    const index = m.content.toLowerCase().indexOf(needle)
    if (index >= 0) found.set(m.conversationId, snippetAround(m.content, index, needle.length))
  })
  return found
}

/** Conversations whose title matches, or that have a matching message. */
export function filterConversations(
  conversations: readonly Conversation[],
  query: string,
  messageMatches: ReadonlyMap<string, string> | undefined,
): Conversation[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...conversations]
  return conversations.filter((c) => c.title.toLowerCase().includes(needle) || !!messageMatches?.has(c.id))
}
