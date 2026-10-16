/** Chat titles from the first exchange (helper model, else the first words of the message). */
import * as core from '../core/api'
import type { Conversation, Id } from '../../../shared/protocol'
import type { BrainEvent, Db } from '../contracts'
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

export function fallbackTitle(text: string, max = 40): string | null {
  const t = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(TRAILING_PUNCTUATION, '')}…`
}

const UNTITLED = /^(new chat|untitled|)$/i

export function needsTitle(conversation: Pick<Conversation, 'title'> | undefined): boolean {
  return !!conversation && UNTITLED.test(conversation.title.trim())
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
    return cleanTitle(raw) ?? fallbackTitle(userText)
  } catch (err) {
    warn('title', err)
    return fallbackTitle(userText)
  }
}

/**
 * core/api has no updateConversation yet (requested). Until it lands, titles are only written when core exposes it;
 * otherwise this is a no-op and core's own titling (if any) applies.
 */
function conversationUpdater(): ((db: Db, id: Id, patch: Partial<Conversation>) => unknown) | undefined {
  const update = (core as unknown as Record<string, unknown>).updateConversation
  return typeof update === 'function' ? (update as (db: Db, id: Id, patch: Partial<Conversation>) => unknown) : undefined
}

/** afterTurn piece: titles an untitled chat after its first exchange. Never throws. */
export async function titleIfNeeded(ctx: HarnessCtx & { emit(e: BrainEvent): void }, conversationId: Id, userText: string, reply: string): Promise<string | null> {
  try {
    const update = conversationUpdater()
    if (!update || !needsTitle(core.getConversation(ctx.db, conversationId))) return null
    const title = await makeTitle(ctx, userText, reply)
    if (!title) return null
    update(ctx.db, conversationId, { title })
    ctx.emit({ type: 'title', conversationId, title })
    return title
  } catch (err) {
    warn('title', err)
    return null
  }
}
