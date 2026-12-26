/**
 * Picks the memories worth putting in front of the model for this turn.
 *
 * Always: pinned memories and standing instructions. Then the most relevant of the rest, by bge-m3 similarity to the
 * new message (and, more weakly, to the last few turns), plus a small keyword-overlap bonus and recency / use-count
 * boosts, within a token budget.
 *
 * bge-m3 similarities are compressed (live calibration, evals/lib/calibrate-embeddings.mjs: unrelated pairs land at
 * 0.30–0.48, related ones at 0.50–0.65), so a fixed cut-off alone either floods or starves the prompt. A memory
 * qualifies when it is strongly similar in absolute terms, or clearly above the other memories for this message (z-score).
 */
import type { Memory } from '../../../../shared/protocol'
import type { Db } from '../../contracts'
import { estimateTokens, keywords } from '../text'
import { listMemories, markUsed, similarity, type StoredMemory } from './store'

export const MEMORY_BUDGET_TOKENS = 1200
/** share of the budget the always-included memories may take */
const ALWAYS_SHARE = 0.5
const MAX_RELEVANT = 12

/** similarity at which a memory is relevant no matter how the others score */
export const STRONG_SIM = 0.56
/** floor for the relative test */
export const MIN_SIM = 0.43
/** with few memories the z-score is meaningless; use this absolute bar instead */
export const SMALL_SET_SIM = 0.5
const SMALL_SET = 8
const Z_MIN = 1.0
/** recent turns describe the topic less precisely than the message itself */
const CONTEXT_WEIGHT = 0.85
const KEYWORD_BONUS = 0.05
const KEYWORD_BONUS_MAX = 0.12
const RECENCY_BOOST = 0.04
const RECENCY_HALF_LIFE_DAYS = 45
const USE_BOOST = 0.03

export interface RetrievalQuery {
  /** embedding of the new message */
  message?: Float32Array
  /** embedding of the last few turns */
  context?: Float32Array
  /** text used for the keyword bonus / fallback */
  text: string
}

export interface ScoredMemory {
  memory: StoredMemory
  /** semantic relevance before boosts */
  relevance: number
  score: number
  eligible: boolean
}

const DAY = 86_400_000

export function recencyBoost(m: Pick<Memory, 'updatedAt' | 'lastUsedAt'>, now: number): number {
  const last = Math.max(m.updatedAt, m.lastUsedAt ?? 0)
  const days = Math.max(0, (now - last) / DAY)
  return RECENCY_BOOST * Math.pow(0.5, days / RECENCY_HALF_LIFE_DAYS)
}

export function useBoost(m: Pick<Memory, 'useCount'>): number {
  return USE_BOOST * Math.min(1, Math.log1p(m.useCount ?? 0) / Math.log(21))
}

/** cheap stemming so "reels" ~ "reel", "deploys" ~ "deploy", "building" ~ "build" */
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w)

export function stems(text: string): Set<string> {
  return new Set([...keywords(text)].map(stem))
}

function keywordOverlap(memoryText: string, query: Set<string>): number {
  if (!query.size) return 0
  let n = 0
  for (const w of stems(memoryText)) if (query.has(w)) n++
  return n
}

function meanStd(values: number[]): { mean: number; std: number } {
  if (!values.length) return { mean: 0, std: 0 }
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length
  return { mean, std: Math.sqrt(variance) }
}

/** Pure scoring of the non-always memories against a query. */
export function scoreMemories(candidates: readonly StoredMemory[], query: RetrievalQuery, now: number): ScoredMemory[] {
  const words = stems(query.text)
  const semantic = !!query.message
  const rel = candidates.map((m) => {
    if (!semantic || !m.embedding) return 0
    return Math.max(similarity(m.embedding, query.message), CONTEXT_WEIGHT * similarity(m.embedding, query.context))
  })
  const { mean, std } = meanStd(rel.filter((_, i) => !!candidates[i]!.embedding))
  const small = candidates.length < SMALL_SET

  return candidates.map((memory, i) => {
    const overlap = keywordOverlap(memory.text, words)
    const bonus = Math.min(KEYWORD_BONUS_MAX, KEYWORD_BONUS * overlap)
    const boosts = recencyBoost(memory, now) + useBoost(memory)
    if (!semantic || !memory.embedding) {
      // keyword fallback: needs real overlap; two words is a solid signal, one is weak
      const relevance = overlap * 0.1
      return { memory, relevance, score: relevance + boosts, eligible: overlap >= 1 }
    }
    const relevance = rel[i]! + bonus
    const z = std > 0 ? (rel[i]! - mean) / std : 0
    const eligible = relevance >= STRONG_SIM || (small ? relevance >= SMALL_SET_SIM : relevance >= MIN_SIM && z >= Z_MIN)
    return { memory, relevance, score: relevance + boosts, eligible }
  })
}

/** Always-included memories: pinned first, then standing instructions, newest first. */
export function alwaysMemories(all: readonly StoredMemory[]): StoredMemory[] {
  return all
    .filter((m) => m.pinned || m.kind === 'instruction')
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
}

const lineCost = (m: Pick<Memory, 'text'>) => estimateTokens(m.text) + 4

/** Fills the budget: always-memories (up to their share), then the best eligible relevant ones. */
export function selectMemories(
  all: readonly StoredMemory[],
  query: RetrievalQuery,
  now: number,
  budgetTokens = MEMORY_BUDGET_TOKENS,
): { always: StoredMemory[]; relevant: ScoredMemory[] } {
  const always: StoredMemory[] = []
  let used = 0
  for (const m of alwaysMemories(all)) {
    const cost = lineCost(m)
    if (used + cost > budgetTokens * ALWAYS_SHARE) break
    always.push(m)
    used += cost
  }
  const alwaysIds = new Set(alwaysMemories(all).map((m) => m.id))
  const ranked = scoreMemories(
    all.filter((m) => !alwaysIds.has(m.id)),
    query,
    now,
  )
    .filter((s) => s.eligible)
    .sort((a, b) => b.score - a.score)
  const relevant: ScoredMemory[] = []
  for (const s of ranked) {
    if (relevant.length >= MAX_RELEVANT) break
    const cost = lineCost(s.memory)
    if (used + cost > budgetTokens) continue
    relevant.push(s)
    used += cost
  }
  return { always, relevant }
}

export interface RetrievedMemories {
  memories: StoredMemory[]
  /** how many came from relevance (the rest are pinned / instructions) */
  relevantCount: number
}

/** Loads, scores, selects and marks memories as used. */
export function retrieve(db: Db, query: RetrievalQuery, now: number, budgetTokens = MEMORY_BUDGET_TOKENS, projectId: string | null = null): RetrievedMemories {
  const all = listMemories(db, { withEmbeddings: true, projectId })
  if (!all.length) return { memories: [], relevantCount: 0 }
  const { always, relevant } = selectMemories(all, query, now, budgetTokens)
  const memories = [...always, ...relevant.map((r) => r.memory)]
  markUsed(
    db,
    memories.map((m) => m.id),
    now,
  )
  return { memories, relevantCount: relevant.length }
}

/** Ranked semantic search for the API (`GET /memories?q=`) and the recall tool. */
export function searchMemories(db: Db, query: RetrievalQuery, now: number, limit = 20, projectId?: string | null): { memory: StoredMemory; score: number }[] {
  const all = listMemories(db, { withEmbeddings: true, projectId })
  const scored = scoreMemories(all, query, now)
  return scored
    .filter((s) => (query.message ? s.relevance >= MIN_SIM - 0.05 : s.relevance > 0))
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, limit)
    .map((s) => ({ memory: s.memory, score: Math.round(s.relevance * 1000) / 1000 }))
}
