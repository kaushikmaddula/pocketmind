/**
 * Style card: the owner's answer preferences learned from 👍/👎 feedback (with reasons), injected into every prompt.
 * Each feedback is stored; a 👎 with a reason or any 👍 updates the card right away; a weekly timer rebuilds it from
 * the recent feedback so one-off reactions fade and repeated ones stick.
 */
import type { Message, StyleCard } from '../../../shared/protocol'
import type { Db } from '../contracts'
import { getMessage, newId } from '../core/api'
import { helperJson, warn, type HarnessCtx } from './helper'
import { STYLE_MAX_RULES } from './prompt'
import { getStyle, putStyle } from './state'
import { asArray, asString, clip, isRecord, looksSecret, normalizeText } from './text'

export const STYLE_MAX_EXAMPLES = 6

export const FEEDBACK_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS harness_feedback (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    rating INTEGER NOT NULL,
    reason TEXT,
    question TEXT,
    answer TEXT,
    model TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS harness_feedback_created ON harness_feedback(created_at)`,
]

export interface FeedbackRow {
  [k: string]: string | number | null
  id: string
  message_id: string
  rating: number
  reason: string | null
  question: string | null
  answer: string | null
  model: string | null
  created_at: number
}

export const STYLE_SYSTEM_PROMPT = `You maintain a short style card for a personal AI assistant: rules about how its owner likes answers, learned from the owner's feedback. The card is added to every prompt, so every rule must be concrete, general enough to apply again, and phrased as an instruction ("Lead with the price in ₹, then the reasons", "No closing summaries").

You get the current card and new feedback (question, the answer, 👍 or 👎, and the owner's reason when given).
- 👎 with a reason: add or sharpen a rule that would have prevented it. If an existing rule conflicts, rewrite it.
- 👍: only add a rule or an example if the answer shows a clear, reusable pattern the card does not cover yet.
- Merge overlapping rules. At most ${STYLE_MAX_RULES} rules, most important first. Drop rules the newer feedback contradicts.
- Examples are optional short pairs: "good" is a short excerpt of the right way (under 40 words), "bad" the wrong way, "note" why. At most ${STYLE_MAX_EXAMPLES}.
- Never include personal facts, secrets or topic-specific content in rules: only how to answer.
- If nothing should change, return the card unchanged.

Return JSON: {"rules":["…"],"examples":[{"good":"…","bad":"…","note":"…"}]}`

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['rules', 'examples'],
  properties: {
    rules: { type: 'array', items: { type: 'string' } },
    examples: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['good', 'bad', 'note'],
        properties: { good: { type: 'string' }, bad: { type: 'string' }, note: { type: 'string' } },
      },
    },
  },
}

/** Validates a card from the helper or from PUT /style. */
export function sanitizeCard(raw: unknown, now: number): StyleCard {
  const card: StyleCard = { rules: [], examples: [], updatedAt: now }
  if (!isRecord(raw)) return card
  const seen = new Set<string>()
  for (const r of asArray(raw.rules)) {
    const rule = typeof r === 'string' ? normalizeText(r, 240) : ''
    const key = rule.toLowerCase()
    if (rule.length < 3 || looksSecret(rule) || seen.has(key)) continue
    seen.add(key)
    card.rules.push(rule)
    if (card.rules.length >= STYLE_MAX_RULES) break
  }
  for (const e of asArray(raw.examples)) {
    if (!isRecord(e)) continue
    const good = normalizeText(asString(e.good) ?? '', 400)
    if (good.length < 3 || looksSecret(good)) continue
    const bad = normalizeText(asString(e.bad) ?? '', 300)
    const note = normalizeText(asString(e.note) ?? '', 200)
    card.examples.push({ good, ...(bad ? { bad } : {}), ...(note ? { note } : {}) })
    if (card.examples.length >= STYLE_MAX_EXAMPLES) break
  }
  return card
}

function cardText(card: StyleCard): string {
  return JSON.stringify({ rules: card.rules, examples: card.examples })
}

function feedbackText(rows: readonly Pick<FeedbackRow, 'rating' | 'reason' | 'question' | 'answer'>[]): string {
  return rows
    .map((r, i) =>
      [
        `Feedback ${i + 1}: ${r.rating > 0 ? '👍' : '👎'}${r.reason ? ` — reason: "${clip(r.reason, 300)}"` : ''}`,
        `Question: ${clip(r.question ?? '', 500)}`,
        `Answer: ${clip(r.answer ?? '', 1200)}`,
      ].join('\n'),
    )
    .join('\n\n')
}

export function recordFeedback(db: Db, message: Message, feedback: { rating: 1 | -1; reason?: string }, question: string | undefined, now: number): FeedbackRow {
  const row: FeedbackRow = {
    id: newId(),
    message_id: message.id,
    rating: feedback.rating,
    reason: feedback.reason?.trim() || null,
    question: question ? clip(question, 2000) : null,
    answer: clip(message.text, 4000),
    model: message.model ?? null,
    created_at: now,
  }
  db.run('DELETE FROM harness_feedback WHERE message_id = ?', message.id)
  db.run(
    'INSERT INTO harness_feedback (id, message_id, rating, reason, question, answer, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    row.id,
    row.message_id,
    row.rating,
    row.reason,
    row.question,
    row.answer,
    row.model,
    row.created_at,
  )
  return row
}

export function recentFeedback(db: Db, limit = 40): FeedbackRow[] {
  return db.all<FeedbackRow>('SELECT * FROM harness_feedback ORDER BY created_at DESC LIMIT ?', limit)
}

/** Asks the helper to fold feedback into the card; returns the new card (not saved). */
export async function updateCard(ctx: HarnessCtx, current: StyleCard, rows: readonly FeedbackRow[], mode: 'update' | 'rebuild'): Promise<StyleCard> {
  const intro =
    mode === 'rebuild'
      ? 'Weekly refresh: rebuild the card from the recent feedback below. Keep current rules that the feedback supports or does not contradict (the owner may have written them).'
      : 'New feedback to fold into the card:'
  const raw = await helperJson<Record<string, unknown>>(ctx, {
    feature: 'style',
    system: STYLE_SYSTEM_PROMPT,
    user: `Current card:\n${cardText(current)}\n\n${intro}\n\n${feedbackText(rows)}`,
    schemaName: 'style_card',
    schema: SCHEMA,
    maxTokens: 900,
  })
  const next = sanitizeCard(raw, ctx.now().getTime())
  // a helper that returns nothing must not wipe a working card
  if (!next.rules.length && current.rules.length) return current
  return next
}

/** onFeedback: store it, then update the card when the feedback says something. Never throws. */
export async function learnStyle(ctx: HarnessCtx, message: Message, feedback: { rating: 1 | -1; reason?: string }): Promise<StyleCard | undefined> {
  try {
    if (message.role !== 'assistant') return undefined
    let question: string | undefined
    try {
      question = message.parentId ? getMessage(ctx.db, message.parentId)?.text : undefined
    } catch {
      question = undefined
    }
    const row = recordFeedback(ctx.db, message, feedback, question, ctx.now().getTime())
    if (feedback.rating < 0 && !row.reason) return undefined // a bare 👎 says too little; the weekly refresh weighs it
    const current = getStyle(ctx)
    const next = await updateCard(ctx, current, [row], 'update')
    if (cardText(next) === cardText(current)) return current
    return putStyle(ctx, next)
  } catch (err) {
    warn('style update', err)
    return undefined
  }
}

/** Weekly timer: rebuild from the last 40 feedback items. Never throws. */
export async function refreshStyle(ctx: HarnessCtx): Promise<StyleCard | undefined> {
  try {
    const rows = recentFeedback(ctx.db, 40)
    if (!rows.length) return undefined
    const current = getStyle(ctx)
    const next = await updateCard(ctx, current, rows.reverse(), 'rebuild')
    return putStyle(ctx, next)
  } catch (err) {
    warn('style refresh', err)
    return undefined
  }
}
