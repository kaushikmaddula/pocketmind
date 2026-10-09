import { db } from '@/lib/db'
import { resolveHelper, runHelper, warnBackground, type Helper } from '@/lib/memory/helper'
import type { ConversationSummary, Message, Settings } from '@/lib/types'
import type { CompactionPlan } from './context'
import { earlierAttachmentNote } from './history'

export const SUMMARY_OUTPUT_TOKENS = 700
/** per message and in total, so the helper call stays small and quick */
const MESSAGE_CLIP_CHARS = 2400
const TRANSCRIPT_MAX_CHARS = 36_000

export const COMPACTION_SYSTEM_PROMPT = `You condense the older part of a chat between a user and an AI assistant, so the assistant can continue the chat without those messages.

Write compact notes (Markdown bullets, at most ~250 words) that keep: the user's goals, constraints and preferences; facts, numbers and names given; decisions and conclusions reached; code, file and function names; open questions and anything the assistant promised to do next. If earlier notes are given, merge them with the new messages into one updated set. Drop small talk and anything later superseded. Write in the language of the chat. Output only the notes.`

function clip(text: string, max: number): string {
  const t = text.trim()
  if (t.length <= max) return t
  const head = Math.floor(max * 0.7)
  return `${t.slice(0, head).trimEnd()}\n[…]\n${t.slice(t.length - (max - head)).trimStart()}`
}

function line(m: Message, max: number): string | null {
  if (m.role === 'assistant') {
    if (m.status === 'error' || !m.content.trim()) return null
    return `Assistant: ${clip(m.content, max)}`
  }
  const notes = (m.attachments ?? []).map(earlierAttachmentNote)
  const text = [m.content.trim() ? clip(m.content, max) : '', ...notes].filter(Boolean).join('\n')
  return text ? `User: ${text}` : null
}

/** Pure: the helper request that folds `dropped` into `previous`. */
export function buildCompactionPrompt(previous: string | undefined, dropped: readonly Message[]): { system: string; user: string } {
  const perMessage = Math.max(400, Math.min(MESSAGE_CLIP_CHARS, Math.floor(TRANSCRIPT_MAX_CHARS / Math.max(1, dropped.length))))
  const transcript = dropped
    .map((m) => line(m, perMessage))
    .filter(Boolean)
    .join('\n\n')
  const parts: string[] = []
  if (previous?.trim()) parts.push(`<earlier_notes>\n${previous.trim()}\n</earlier_notes>`)
  parts.push(`<messages>\n${transcript}\n</messages>`)
  return { system: COMPACTION_SYSTEM_PROMPT, user: parts.join('\n\n') }
}

/** Strips reasoning tags and wrapper chatter from the helper's reply. */
export function cleanSummary(raw: string): string | null {
  const text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?(earlier_notes|messages|notes|summary)>/gi, '')
    .replace(/^\s*(here (is|are)[^\n]*:|summary:|notes:)\s*/i, '')
    .trim()
  return text.length >= 20 ? text : null
}

/**
 * Saves the summary unless the chat changed underneath: a different summary was written meanwhile,
 * or one of the summarized messages was edited or deleted.
 */
export async function applySummary(conversationId: string, plan: CompactionPlan, summary: ConversationSummary): Promise<boolean> {
  return db.transaction('rw', db.conversations, db.messages, async () => {
    const conversation = await db.conversations.get(conversationId)
    if (!conversation || conversation.summary?.upToMessageId !== plan.baseUpToMessageId) return false
    const current = await db.messages.bulkGet(plan.drop.map((m) => m.id))
    if (current.some((m, i) => !m || m.content !== plan.drop[i]?.content)) return false
    await db.conversations.update(conversationId, { summary })
    return true
  })
}

async function compact(conversationId: string, plan: CompactionPlan, settings: Settings, helper?: Helper | null): Promise<ConversationSummary | null> {
  const h = helper ?? (await resolveHelper(settings))
  if (!h) return null
  const { system, user } = buildCompactionPrompt(plan.previous?.text, plan.drop)
  const text = cleanSummary(await runHelper(h, system, user, SUMMARY_OUTPUT_TOKENS))
  if (!text) return null
  const summary: ConversationSummary = { text, upToMessageId: plan.upToMessageId, createdAt: Date.now() }
  return (await applySummary(conversationId, plan, summary)) ? summary : null
}

const inflight = new Map<string, Promise<ConversationSummary | null>>()

/** The compaction running for this chat, if any. */
export function compactionInFlight(conversationId: string): Promise<ConversationSummary | null> | undefined {
  return inflight.get(conversationId)
}

/**
 * Summarizes `plan.drop` (plus the previous summary) with the helper model into `conversation.summary`.
 * One run per chat at a time (joins a running one). Resolves null when skipped or failed; never rejects.
 */
export function startCompaction(
  conversationId: string,
  plan: CompactionPlan,
  settings: Settings,
  helper?: Helper | null,
): Promise<ConversationSummary | null> {
  const running = inflight.get(conversationId)
  if (running) return running
  const run = compact(conversationId, plan, settings, helper)
    .catch((err) => {
      warnBackground('compaction', err)
      return null
    })
    .finally(() => {
      if (inflight.get(conversationId) === run) inflight.delete(conversationId)
    })
  inflight.set(conversationId, run)
  return run
}

/** Resolves with the compaction result, or 'timeout' after `ms` / when `signal` aborts. */
export function waitForCompaction<T>(pending: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | 'timeout'> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve('timeout')
    const done = (value: T | 'timeout') => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(value)
    }
    const onAbort = () => done('timeout')
    const timer = setTimeout(() => done('timeout'), ms)
    signal?.addEventListener('abort', onAbort, { once: true })
    pending.then(done, () => done('timeout'))
  })
}
