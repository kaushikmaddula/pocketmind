import type { ChatRequestMessage } from '@/lib/providers'
import type { ConversationSummary, Message, ModelInfo } from '@/lib/types'
import { continuationTail, mapHistory, turnStarts } from './history'
import { buildSystemMessages, type Clock } from './systemPrompt'
import { contextBudget, estimateMessageTokens, estimateTextTokens, fullContextBudget, MESSAGE_OVERHEAD_TOKENS, type ContextBudget } from './tokens'

/** Pre-compact in the background once a chat uses this share of its budget. */
export const PRECOMPACT_RATIO = 0.8
/** A compaction drops old turns until the rest fits in this share of the budget (room to grow before the next one). */
export const COMPACT_TARGET_RATIO = 0.5
/** Room kept for the summary that replaces the dropped turns. */
const SUMMARY_RESERVE_TOKENS = 700
/** Most recent turns that are never summarized away. */
const KEEP_TURNS = 2

export interface ContextInput {
  model: Pick<ModelInfo, 'contextLength' | 'inputModalities' | 'kind'>
  /** stored messages in order, ending with the user message being answered */
  history: readonly Message[]
  systemPrompt?: string
  memoryPrompt?: string | null
  webSearch?: boolean
  summary?: ConversationSummary
  /** text of an interrupted reply being continued */
  partial?: string
  maxOutputTokens?: number
  /** false = no 64k cap: use the model's whole window and never summarize */
  autoCompact: boolean
  clock?: Clock
}

export interface BuiltContext {
  messages: ChatRequestMessage[]
  /** estimated prompt tokens of `messages` */
  tokens: number
  budget: ContextBudget
  /** stored messages covered by the summary that was sent */
  summarized: number
  /** older messages left out without being summarized (over budget, no summary ready) */
  dropped: number
  /** the full history (after the summary) didn't fit the budget */
  overBudget: boolean
  /** estimated tokens of the full history (after the summary) */
  fullTokens: number
}

/** The summary is used only if it still points at a message before the last one; otherwise it's stale. */
export function splitAtSummary(
  history: readonly Message[],
  summary: ConversationSummary | undefined,
): { summary?: ConversationSummary; covered: number; rest: readonly Message[] } {
  if (!summary?.text.trim()) return { covered: 0, rest: history }
  const i = history.findIndex((m) => m.id === summary.upToMessageId)
  if (i < 0 || i >= history.length - 1) return { covered: 0, rest: history }
  return { summary, covered: i + 1, rest: history.slice(i + 1) }
}

interface Prepared {
  summary?: ConversationSummary
  covered: number
  rest: readonly Message[]
  system: ChatRequestMessage[]
  systemTokens: number
  tail: ChatRequestMessage[]
  tailTokens: number
  /** request message + tokens per stored message of `rest` */
  entries: { index: number; message: ChatRequestMessage; tokens: number }[]
  /** turn start indexes within `rest` */
  starts: number[]
  budget: ContextBudget
}

function prepare(input: ContextInput): Prepared {
  const { summary, covered, rest } = splitAtSummary(input.history, input.summary)
  const system = buildSystemMessages({
    systemPrompt: input.systemPrompt,
    memoryPrompt: input.memoryPrompt,
    summary: summary?.text,
    webSearch: input.webSearch,
    clock: input.clock,
  })
  const tail = input.partial === undefined ? [] : continuationTail(input.partial)
  const entries = mapHistory(rest, input.model).map((m) => ({ ...m, tokens: estimateMessageTokens(m.message) }))
  return {
    summary,
    covered,
    rest,
    system,
    systemTokens: system.reduce((n, m) => n + estimateTextTokens(m.content) + MESSAGE_OVERHEAD_TOKENS, 0),
    tail,
    tailTokens: tail.reduce((n, m) => n + estimateMessageTokens(m), 0),
    entries,
    starts: turnStarts(rest),
    budget: input.autoCompact ? contextBudget(input.model, input.maxOutputTokens) : fullContextBudget(input.model, input.maxOutputTokens),
  }
}

/** Tokens of the entries from stored index `from` on. */
function tokensFrom(p: Prepared, from: number): number {
  let n = 0
  for (const e of p.entries) if (e.index >= from) n += e.tokens
  return n
}

/**
 * Pure: system (+ memory + summary) and as many recent turns as fit the budget, oldest dropped first.
 * The last turn is always sent, even when it alone is over budget.
 */
export function buildContext(input: ContextInput): BuiltContext {
  const p = prepare(input)
  const fixed = p.systemTokens + p.tailTokens
  const fullTokens = fixed + tokensFrom(p, 0)
  let from = 0
  if (fullTokens > p.budget.budget) {
    from = p.starts.at(-1) ?? 0
    for (const start of p.starts) {
      if (fixed + tokensFrom(p, start) <= p.budget.budget) {
        from = start
        break
      }
    }
  }
  const kept = p.entries.filter((e) => e.index >= from)
  return {
    messages: [...p.system, ...kept.map((e) => e.message), ...p.tail],
    tokens: fixed + kept.reduce((n, e) => n + e.tokens, 0),
    budget: p.budget,
    summarized: p.covered,
    dropped: from,
    overBudget: fullTokens > p.budget.budget,
    fullTokens,
  }
}

export interface CompactionPlan {
  /** oldest turns to fold into the summary, in order */
  drop: Message[]
  /** summary they extend (still valid), if any */
  previous?: ConversationSummary
  /** `conversation.summary.upToMessageId` when planned, so a concurrent change isn't overwritten */
  baseUpToMessageId?: string
  /** last message the new summary covers */
  upToMessageId: string
}

/**
 * Which old turns to summarize so the rest fits in COMPACT_TARGET_RATIO of the budget (keeping the last two turns).
 * null when there's nothing worth summarizing.
 */
export function planCompaction(input: ContextInput): CompactionPlan | null {
  if (!input.autoCompact || input.model.kind !== 'chat') return null
  const p = prepare(input)
  const keepFrom = p.starts.length > KEEP_TURNS ? p.starts[p.starts.length - KEEP_TURNS]! : undefined
  if (keepFrom === undefined) return null
  const target = p.budget.budget * COMPACT_TARGET_RATIO - SUMMARY_RESERVE_TOKENS
  const fixed = p.systemTokens + p.tailTokens
  let cut = keepFrom
  for (const start of p.starts) {
    if (start === 0) continue
    if (start > keepFrom) break
    cut = start
    if (fixed + tokensFrom(p, start) <= target) break
  }
  const drop = p.rest.slice(0, cut)
  const last = drop.at(-1)
  if (!last) return null
  return {
    drop,
    ...(p.summary ? { previous: p.summary } : {}),
    ...(input.summary ? { baseUpToMessageId: input.summary.upToMessageId } : {}),
    upToMessageId: last.id,
  }
}

/** The chat is close enough to its budget that the next turn should find a summary ready. */
export function shouldPrecompact(input: ContextInput): boolean {
  if (!input.autoCompact || input.model.kind !== 'chat') return false
  const p = prepare(input)
  return p.systemTokens + p.tailTokens + tokensFrom(p, 0) > p.budget.budget * PRECOMPACT_RATIO
}

export interface ContextMeter {
  /** estimated prompt tokens the next request would send */
  tokens: number
  /** context window considered */
  window: number
  /** stored messages represented by the summary */
  summarized: number
  /** older messages that would be left out */
  dropped: number
}

/** For the chat settings sheet: what the next request would carry. */
export function contextMeter(input: ContextInput): ContextMeter {
  const ctx = buildContext(input)
  return { tokens: ctx.tokens, window: ctx.budget.window, summarized: ctx.summarized, dropped: Math.max(0, ctx.dropped) }
}
