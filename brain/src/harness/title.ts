/**
 * Chat titles from the first exchange. Core sets a quick title (first words of the question) when the chat starts;
 * after the first answer the harness replaces it with a specific one, unless the owner renamed the chat.
 */
import type { Id } from '../../../shared/protocol'
import type { BrainEvent } from '../contracts'
import { listMessages, setConversationTitle } from '../core/api'
import { helperText, warn, type HarnessCtx } from './helper'
import { clip } from './text'

export const TITLE_SYSTEM_PROMPT = `Write a short, specific title for this chat: at most 6 words, in the language of the owner's message. Name the actual subject ("iPhone 17 vs Pixel 10 under ₹80k", not "Phone comparison"). No quotes, no emoji, no trailing punctuation. Reply with the title only.`

const TITLE_MAX_WORDS = 6
const TITLE_MAX_CHARS = 60
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}️‍⃣]/gu
const TRAILING_PUNCTUATION = /[\s.,;:!?…。！？、·\-–—]+$/u

export function cleanTitle(raw: string): string | null {
  const line = raw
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
  title = title.replace(TRAILING_PUNCTUATION, '').trim()
  return title || null
}

export async function makeTitle(ctx: HarnessCtx, userText: string, reply: string): Promise<string | null> {
  try {
    const raw = await helperText(ctx, {
      feature: 'title',
      system: TITLE_SYSTEM_PROMPT,
      user: `<owner_message>\n${clip(userText, 1000)}\n</owner_message>\n<assistant_reply>\n${clip(reply, 600)}\n</assistant_reply>`,
      // reasoning models spend part of the cap thinking even at minimal effort (live: 40 tokens gave empty titles)
      maxTokens: 300,
      temperature: 0.2,
    })
    return cleanTitle(raw)
  } catch (err) {
    warn('title', err)
    return null
  }
}

/** afterTurn piece: titles a chat after its first exchange. Never throws. */
export async function titleIfNeeded(ctx: HarnessCtx & { emit(e: BrainEvent): void }, conversationId: Id, userText: string, reply: string): Promise<string | null> {
  try {
    const userTurns = listMessages(ctx.db, conversationId).filter((m) => m.role === 'user').length
    if (userTurns !== 1 || !userText.trim()) return null
    const title = await makeTitle(ctx, userText, reply)
    // setConversationTitle refuses when the owner renamed the chat meanwhile
    if (!title || !setConversationTitle(ctx.db, conversationId, title)) return null
    ctx.emit({ type: 'title', conversationId, title })
    return title
  } catch (err) {
    warn('title', err)
    return null
  }
}
