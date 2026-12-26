/** Saving memories with duplicate protection (exact key match, then embedding near-duplicates). */
import type { Id, MemoryKind } from '../../../../shared/protocol'
import { BrainError, type Db, type ModelClient } from '../../contracts'
import { looksSecret, normalizeText, textKey } from '../text'
import { embedOne } from './embed'
import { findByKey, insertMemory, listMemories, similarity, updateMemory, type MemorySource, type StoredMemory } from './store'

/**
 * Auto-merge only near-verbatim restatements. Live bge-m3 (evals/reports/live-harness-*.md): paraphrases score
 * 0.72–0.95, but contradictions like "Lives in Hyderabad" / "Lives in Bangalore" reach 0.77, so similarity alone
 * can't tell a duplicate from a change. Above 0.9 it's safe; everything between is left to the extractor (which sees
 * similar memories and updates them) and the LLM curator.
 */
export const NEAR_DUPLICATE_SIM = 0.9

export interface SaveInput {
  text: string
  kind: MemoryKind
  pinned?: boolean
  source: MemorySource
  sourceConversationId?: Id
  projectId?: Id
  createdAt?: number
  updatedAt?: number
}

export interface SaveResult {
  memory: StoredMemory
  /** created = new row · existing = an equivalent memory was kept · replaced = a near-duplicate got the new wording */
  outcome: 'created' | 'existing' | 'replaced'
}

/** The numbers in a text, normalised ("₹2,00,000" → "200000"), as a comparable key. */
export function numbersOf(text: string): string {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
    .map((n) => n.replace(/,/g, ''))
    .sort()
    .join('|')
}

/** Cleans memory text; throws bad_request for empty or secret-looking text. */
export function cleanMemoryText(text: string): string {
  const clean = normalizeText(text)
  if (clean.length < 2) throw new BrainError('bad_request', 'Memory text is empty', false, 400)
  if (looksSecret(clean)) throw new BrainError('bad_request', 'That looks like a password, key or account number. Memories never store secrets.', false, 400)
  return clean
}

export function findNearDuplicate(
  all: readonly StoredMemory[],
  embedding: Float32Array | undefined,
  exceptId?: Id,
): { memory: StoredMemory; sim: number } | undefined {
  if (!embedding) return undefined
  let best: { memory: StoredMemory; sim: number } | undefined
  for (const m of all) {
    if (m.id === exceptId || !m.embedding) continue
    const sim = similarity(m.embedding, embedding)
    if (sim >= NEAR_DUPLICATE_SIM && (!best || sim > best.sim)) best = { memory: m, sim }
  }
  return best
}

/**
 * Saves a memory unless an equivalent one exists. With `preferNew` (learned updates), a near-duplicate takes the new
 * wording when it is more specific (longer); otherwise the existing memory is kept.
 */
export async function saveMemory(
  db: Db,
  models: ModelClient,
  input: SaveInput,
  now: number,
  opts: { embedding?: Float32Array; preferNew?: boolean; all?: StoredMemory[] } = {},
): Promise<SaveResult> {
  const text = cleanMemoryText(input.text)
  const exact = findByKey(db, text, input.projectId)
  if (exact) {
    if (input.pinned && !exact.pinned) return { memory: updateMemory(db, exact.id, { pinned: true }, now) ?? exact, outcome: 'existing' }
    return { memory: exact, outcome: 'existing' }
  }
  const embedding = opts.embedding ?? (await embedOne(models, text))
  const near = findNearDuplicate(opts.all?.filter((m) => m.projectId === input.projectId) ?? listMemories(db, { withEmbeddings: true, projectId: input.projectId ?? null }), embedding)
  if (near) {
    // same sentence, different number ("budget ₹1.5 lakh" → "₹2 lakh"): that's a change, and the new value wins
    const changed = numbersOf(text) !== numbersOf(near.memory.text)
    if (changed || (opts.preferNew && text.length > near.memory.text.length && textKey(text) !== textKey(near.memory.text))) {
      const memory = updateMemory(db, near.memory.id, { text, kind: input.kind, embedding: embedding ?? null }, now)
      return { memory: memory ?? near.memory, outcome: 'replaced' }
    }
    return { memory: near.memory, outcome: 'existing' }
  }
  const memory = insertMemory(db, { ...input, text, embedding }, now)
  return { memory, outcome: 'created' }
}
