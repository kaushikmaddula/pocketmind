/** Compaction: dense notes of older turns so long chats keep their decisions and facts without resending everything. */
import type { Message } from '../../../shared/protocol'
import { SUMMARY_HEADING } from './prompt'
import { helperText, warn, type HarnessCtx } from './helper'
import { clip } from './text'

export const SUMMARY_OUTPUT_TOKENS = 900
const MESSAGE_CLIP_CHARS = 2400
const TRANSCRIPT_MAX_CHARS = 40_000

export const COMPACTION_SYSTEM_PROMPT = `You condense the older part of a chat between the owner of a personal AI and the assistant, so the assistant can continue without those messages.

Write dense Markdown notes (at most ~300 words) under these headings, skipping empty ones:
- **Goal**: what the owner is trying to get done in this chat
- **Facts & numbers**: details the owner gave (names, amounts, dates, versions, file/function names, links)
- **Decisions**: what was decided or recommended and accepted, with the reason in a few words
- **Open threads**: unanswered questions, promised next steps, things to check

If earlier notes are given, merge them with the new messages into one updated set. Drop small talk and anything later superseded. Keep exact values. Write in the language of the chat. Output only the notes.`

function line(m: Message, max: number): string | null {
  const text = m.text.trim()
  if (m.role === 'assistant') {
    if (m.status === 'error' || !text) return null
    return `Assistant: ${clip(text, max)}`
  }
  const atts = m.attachments?.length ? `\n[Attached: ${m.attachments.map((a) => a.name).join(', ')}]` : ''
  return text || atts ? `Owner: ${clip(text, max)}${atts}` : null
}

/** Pure: the helper request. An earlier summary passed as a leading pseudo-message is merged in. */
export function buildCompactionInput(messages: readonly Message[], previous?: string): string {
  const perMessage = Math.max(400, Math.min(MESSAGE_CLIP_CHARS, Math.floor(TRANSCRIPT_MAX_CHARS / Math.max(1, messages.length))))
  const transcript = messages
    .map((m) => line(m, perMessage))
    .filter(Boolean)
    .join('\n\n')
  const parts: string[] = []
  if (previous?.trim()) parts.push(`<earlier_notes>\n${previous.trim()}\n</earlier_notes>`)
  parts.push(`<messages>\n${transcript}\n</messages>`)
  return parts.join('\n\n')
}

export function cleanSummary(raw: string): string | null {
  const text = raw
    .replace(/<\/?(earlier_notes|messages|notes|summary)>/gi, '')
    .replace(new RegExp(`^\\s*${SUMMARY_HEADING.replace(/[#]/g, '\\#')}\\s*`, 'i'), '')
    .replace(/^\s*(here (is|are)[^\n]*:|summary:|notes:)\s*/i, '')
    .trim()
  return text.length >= 20 ? text : null
}

/** Plain fallback when the helper fails: the last lines of each message. */
export function fallbackSummary(messages: readonly Message[]): string {
  return messages
    .map((m) => line(m, 200))
    .filter(Boolean)
    .join('\n')
}

export async function summarize(messages: Message[], ctx: HarnessCtx, previous?: string): Promise<string> {
  if (!messages.length) return previous ?? ''
  try {
    const raw = await helperText(ctx, {
      feature: 'compaction',
      system: COMPACTION_SYSTEM_PROMPT,
      user: buildCompactionInput(messages, previous),
      maxTokens: SUMMARY_OUTPUT_TOKENS,
    })
    return cleanSummary(raw) ?? fallbackSummary(messages)
  } catch (err) {
    warn('compaction', err)
    return fallbackSummary(messages)
  }
}
