import { db, messagesFor } from '@/lib/db'
import { NEW_CHAT_TITLE } from '@/lib/types'
import { runHelper, warnBackground, type Helper } from './helper'
import { TITLE_SYSTEM_PROMPT } from './prompts'
import { clip } from './text'

export const TITLE_MAX_WORDS = 6
const TITLE_MAX_CHARS = 60
const FALLBACK_TITLE_CHARS = 40
const TITLE_OUTPUT_TOKENS = 60

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu
const TRAILING_PUNCTUATION = /[\s.,;:!?…。！？、·\-–—]+$/u

/** Normalizes a helper reply into a title: one line, ≤ 6 words, no quotes / emoji / markdown / trailing punctuation. */
export function cleanTitle(raw: string): string | null {
  const line = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?[a-z_]+>/gi, '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean)
  if (!line) return null
  let title = line
    .replace(/^(?:chat\s+)?title\s*[:：\-–—]\s*/i, '')
    .replace(/[*_`#>~]/g, '')
    .replace(/["“”„«»‹›]/g, '')
    .replace(EMOJI, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s'‘’\-–—:]+|[\s'‘’]+$/g, '')
  title = title.split(' ').slice(0, TITLE_MAX_WORDS).join(' ')
  if (title.length > TITLE_MAX_CHARS) title = title.slice(0, TITLE_MAX_CHARS)
  title = title.replace(TRAILING_PUNCTUATION, '').replace(/[\s'‘’]+$/, '').trim()
  return title || null
}

/** First ~40 characters of the user's message, cut at a word boundary. */
export function fallbackTitle(text: string, max = FALLBACK_TITLE_CHARS): string | null {
  const t = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(TRAILING_PUNCTUATION, '')}…`
}

function titleInput(userText: string, reply: string | undefined): string {
  const parts = [`<user_message>\n${clip(userText, 1000)}\n</user_message>`]
  if (reply?.trim()) parts.push(`<assistant_reply>\n${clip(reply, 600)}\n</assistant_reply>`)
  return parts.join('\n')
}

/**
 * Titles a still-untitled conversation from its first exchange (helper model, else a text fallback).
 * Never overwrites a title the user set meanwhile. Returns the saved title, or null.
 */
export async function generateTitle(conversationId: string, helper: Helper | null): Promise<string | null> {
  const messages = await messagesFor(conversationId)
  const first = messages.find((m) => m.role === 'user')
  if (!first) return null
  const userText = first.content.trim()
  const reply = messages.find((m) => m.role === 'assistant' && m.createdAt >= first.createdAt && m.content.trim())?.content

  let title: string | null = null
  if (helper && userText) {
    try {
      title = cleanTitle(await runHelper(helper, TITLE_SYSTEM_PROMPT, titleInput(userText, reply), TITLE_OUTPUT_TOKENS))
    } catch (err) {
      warnBackground('title', err)
    }
  }
  title ??= fallbackTitle(userText)
  if (!title || title === NEW_CHAT_TITLE) return null

  const saved = await db.transaction('rw', db.conversations, async () => {
    const conversation = await db.conversations.get(conversationId)
    if (conversation?.title !== NEW_CHAT_TITLE) return false
    await db.conversations.update(conversationId, { title })
    return true
  })
  return saved ? title : null
}
