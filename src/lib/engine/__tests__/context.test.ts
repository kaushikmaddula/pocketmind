import { describe, expect, it } from 'vitest'
import type { Attachment, ConversationSummary, Message } from '@/lib/types'
import { buildContext, contextMeter, planCompaction, shouldPrecompact, splitAtSummary, type ContextInput } from '../context'
import { CONTINUE_PROMPT } from '../history'

const model = { contextLength: 8000, inputModalities: ['text' as const, 'image' as const], kind: 'chat' as const }
const clock = { now: new Date('2026-10-09T10:00:00Z'), timeZone: 'UTC', locale: 'en-US' }
const image: Attachment = { id: 'img', kind: 'image', name: 'cat.jpg', mimeType: 'image/jpeg', size: 10, blob: new Blob(['x']) }

/** `turns` exchanges of ~`chars` characters each (8k model → 3200-token budget ≈ 11k characters). */
function chat(turns: number, chars = 2000): Message[] {
  const out: Message[] = []
  for (let i = 0; i < turns; i++) {
    out.push({ id: `u${i}`, conversationId: 'c', role: 'user', content: `Q${i} ${'q'.repeat(chars)}`, status: 'done', createdAt: i * 2 })
    out.push({ id: `a${i}`, conversationId: 'c', role: 'assistant', content: `A${i} ${'a'.repeat(chars)}`, status: 'done', createdAt: i * 2 + 1 })
  }
  return out
}

function ask(history: Message[], text = 'Next?'): Message[] {
  return [...history, { id: 'next', conversationId: 'c', role: 'user', content: text, status: 'done', createdAt: 999 }]
}

const input = (history: Message[], extra: Partial<ContextInput> = {}): ContextInput => ({ model, history, autoCompact: true, clock, ...extra })
/** history part of the request (after the two system messages), first letters of each */
const contents = (ctx: { messages: { content: string }[] }) => ctx.messages.slice(2).map((m) => m.content.slice(0, 3).trim())

describe('buildContext', () => {
  it('sends everything when it fits', () => {
    const ctx = buildContext(input(ask(chat(2, 200))))
    expect(ctx.overBudget).toBe(false)
    expect(ctx.dropped).toBe(0)
    expect(contents(ctx)).toEqual(['Q0', 'A0', 'Q1', 'A1', 'Nex'])
    expect(ctx.tokens).toBeLessThanOrEqual(ctx.budget.budget)
  })

  it('drops the oldest whole turns to fit the budget, always keeping the last one', () => {
    const ctx = buildContext(input(ask(chat(8))))
    expect(ctx.overBudget).toBe(true)
    expect(ctx.tokens).toBeLessThanOrEqual(ctx.budget.budget)
    const sent = contents(ctx)
    expect(sent.at(-1)).toBe('Nex')
    expect(sent[0]?.startsWith('Q')).toBe(true)
    expect(sent).not.toContain('Q0')
    expect(ctx.dropped).toBe(16 - (sent.length - 1))

    const huge = buildContext(input(ask([], 'x'.repeat(40_000))))
    expect(contents(huge)).toEqual(['xxx'])
  })

  it('uses a valid summary instead of the turns it covers', () => {
    const history = ask(chat(3, 100))
    const summary: ConversationSummary = { text: '- Earlier: talked about q and a', upToMessageId: 'a1', createdAt: 1 }
    const ctx = buildContext(input(history, { summary }))
    expect(ctx.summarized).toBe(4)
    expect(contents(ctx)).toEqual(['Q2', 'A2', 'Nex'])
    expect(ctx.messages[0]?.content).not.toContain('Summary')
    expect(ctx.messages[1]?.content).toContain('## Summary of earlier conversation\n')
    expect(ctx.messages[1]?.content).toContain('- Earlier: talked about q and a')
  })

  it('ignores a stale summary', () => {
    const history = ask(chat(2, 100))
    expect(splitAtSummary(history, { text: 'x', upToMessageId: 'gone', createdAt: 1 }).covered).toBe(0)
    // never covers the message being answered
    expect(splitAtSummary(history, { text: 'x', upToMessageId: 'next', createdAt: 1 }).covered).toBe(0)
    expect(buildContext(input(history, { summary: { text: 'x', upToMessageId: 'gone', createdAt: 1 } })).messages[1]?.content).not.toContain('Summary')
  })

  it('sends images only from the last two user turns', () => {
    const history: Message[] = [
      { id: 'u0', conversationId: 'c', role: 'user', content: 'Old', attachments: [image], status: 'done', createdAt: 0 },
      { id: 'a0', conversationId: 'c', role: 'assistant', content: 'A0', status: 'done', createdAt: 1 },
      { id: 'u1', conversationId: 'c', role: 'user', content: 'Mid', attachments: [image], status: 'done', createdAt: 2 },
      { id: 'a1', conversationId: 'c', role: 'assistant', content: 'A1', status: 'done', createdAt: 3 },
      { id: 'u2', conversationId: 'c', role: 'user', content: 'New', attachments: [image], status: 'done', createdAt: 4 },
    ]
    const sent = buildContext(input(history)).messages
    expect(sent[2]).toEqual({ role: 'user', content: 'Old\n[Earlier image: cat.jpg]' })
    expect(sent[4]?.attachments).toEqual([image])
    expect(sent[6]?.attachments).toEqual([image])
  })

  it('budgets a continuation with its partial reply and continue prompt', () => {
    const ctx = buildContext(input(ask(chat(1, 100)), { partial: 'Half of it' }))
    expect(ctx.messages.slice(-2)).toEqual([
      { role: 'assistant', content: 'Half of it' },
      { role: 'user', content: CONTINUE_PROMPT },
    ])
  })

  it('uses the full window (no 64k cap) when compaction is off', () => {
    const big = { ...model, contextLength: 200_000 }
    const history = ask(chat(100))
    expect(buildContext(input(history, { model: big })).overBudget).toBe(true)
    const off = buildContext(input(history, { model: big, autoCompact: false }))
    expect(off.overBudget).toBe(false)
    expect(off.messages).toHaveLength(2 + 201)
  })
})

describe('planCompaction', () => {
  it('folds the oldest turns into a summary, keeping at least the last two turns', () => {
    const plan = planCompaction(input(ask(chat(8))))!
    expect(plan.drop[0]?.id).toBe('u0')
    expect(plan.upToMessageId).toBe(plan.drop.at(-1)!.id)
    expect(plan.upToMessageId).toMatch(/^a\d$/)
    expect(plan.drop.map((m) => m.id)).not.toContain('a7')
    expect(plan.previous).toBeUndefined()
    expect(plan.baseUpToMessageId).toBeUndefined()
  })

  it('extends an existing summary', () => {
    const summary: ConversationSummary = { text: 'notes', upToMessageId: 'a1', createdAt: 1 }
    const plan = planCompaction(input(ask(chat(10)), { summary }))!
    expect(plan.previous).toEqual(summary)
    expect(plan.baseUpToMessageId).toBe('a1')
    expect(plan.drop[0]?.id).toBe('u2')
  })

  it('leaves the rest within half of the budget when it can', () => {
    const history = ask(chat(12, 600))
    const plan = planCompaction(input(history))!
    const after = buildContext(input(history, { summary: { text: '- notes', upToMessageId: plan.upToMessageId, createdAt: 1 } }))
    expect(after.overBudget).toBe(false)
    expect(after.tokens).toBeLessThanOrEqual(after.budget.budget * 0.5)
  })

  it('has nothing to do for short chats, image models or when compaction is off', () => {
    expect(planCompaction(input(ask(chat(1))))).toBeNull()
    expect(planCompaction(input(ask(chat(8)), { model: { ...model, kind: 'image' } }))).toBeNull()
    expect(planCompaction(input(ask(chat(8)), { autoCompact: false }))).toBeNull()
  })
})

describe('shouldPrecompact', () => {
  it('fires past 80 % of the budget', () => {
    // 8k model → 3200-token budget; each 2000-char message ≈ 580 tokens
    expect(shouldPrecompact(input(chat(1)))).toBe(false)
    expect(shouldPrecompact(input(chat(3)))).toBe(true)
    expect(shouldPrecompact(input(chat(3), { autoCompact: false }))).toBe(false)
  })
})

describe('contextMeter', () => {
  it('reports what the next request carries', () => {
    const summary: ConversationSummary = { text: '- notes', upToMessageId: 'a0', createdAt: 1 }
    const meter = contextMeter(input(chat(2, 100), { summary }))
    expect(meter.window).toBe(8000)
    expect(meter.summarized).toBe(2)
    expect(meter.dropped).toBe(0)
    expect(meter.tokens).toBeGreaterThan(0)
  })
})
