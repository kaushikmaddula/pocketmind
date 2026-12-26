/**
 * Daily memory curator (timer 'harness:curate'). Backfills missing embeddings, then shows the helper model groups of
 * closely related memories plus the rest (all of them while memory is small, only dated events once it is large), and
 * applies its merges and deletions. Pinned memories are never deleted; a merge that involves one keeps the pinned row.
 */
import type { Id } from '../../../../shared/protocol'
import { helperJson, warn, type HarnessCtx } from '../helper'
import { KV_NAMESPACE } from '../state'
import { asArray, asString, isRecord, looksSecret, normalizeText } from '../text'
import { embedSafe } from './embed'
import { deleteMemory, isMemoryKind, listMemories, missingEmbeddings, setEmbedding, similarity, updateMemory, type StoredMemory } from './store'

/**
 * Memories at least this similar are shown together. Live bge-m3: paraphrases 0.72+, contradictions 0.65–0.77,
 * same-topic-different-facts ~0.66, unrelated ~0.36. 0.68 catches the duplicates and most contradictions without
 * chaining whole topics into one group; the helper decides what actually changes.
 */
export const CLUSTER_SIM = 0.68
const MAX_CLUSTER = 8
const MAX_CLUSTERS = 12
const MAX_EVENTS = 30

export const CURATE_SYSTEM_PROMPT = `You tidy the long-term memory of a personal AI assistant that serves one person (the owner). You get groups of closely related memories, then the other memories (each with id, kind and the date it was last updated).

Look for, across ALL listed memories:
- duplicates (same information, different wording) → merge into one memory that keeps every specific detail (names, numbers, dates)
- contradictions (two different cities, an old and a new job or status, a changed preference) → keep the newer one (later date) unless the older is clearly more specific and still true; delete the other, or merge them into one up-to-date memory ("Moved from Hyderabad to Bangalore in Sep 2026")
- events more than 30 days in the past that are no longer useful → delete; if a past event implies a lasting fact (birthday, anniversary, new city, new job), merge it into that fact instead
- different facts that merely share a topic → leave them alone

Be conservative: when unsure, leave memories unchanged. Never invent information. Merged text is one short line with no trailing period.

Return JSON: {"merges":[{"ids":["m1","m3"],"text":"…","kind":"fact"}],"deletes":["m2"]}. Empty arrays when nothing needs to change.`

/** Up to this many memories, the curator sees all of them (contradictions often aren't embedding neighbours). */
export const FULL_REVIEW_MAX = 150
const FINGERPRINT_KEY = 'curate.fingerprint'

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['merges', 'deletes'],
  properties: {
    merges: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ids', 'text', 'kind'],
        properties: {
          ids: { type: 'array', items: { type: 'string' } },
          text: { type: 'string' },
          kind: { type: 'string', enum: ['fact', 'preference', 'person', 'project', 'goal', 'instruction', 'event'] },
        },
      },
    },
    deletes: { type: 'array', items: { type: 'string' } },
  },
}

/** Groups memories whose embeddings are within CLUSTER_SIM of each other (single-link, capped size). */
export function clusterMemories(memories: readonly StoredMemory[], threshold = CLUSTER_SIM): StoredMemory[][] {
  const withVec = memories.filter((m) => m.embedding)
  const parent = withVec.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))
  for (let i = 0; i < withVec.length; i++) {
    for (let j = i + 1; j < withVec.length; j++) {
      if (similarity(withVec[i]!.embedding, withVec[j]!.embedding) >= threshold) parent[find(i)] = find(j)
    }
  }
  const groups = new Map<number, StoredMemory[]>()
  withVec.forEach((m, i) => {
    const root = find(i)
    groups.set(root, [...(groups.get(root) ?? []), m])
  })
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CLUSTER))
    .sort((a, b) => b.length - a.length)
    .slice(0, MAX_CLUSTERS)
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10)

export function buildCurateInput(clusters: StoredMemory[][], others: StoredMemory[], today: string): { input: string; ids: Map<string, StoredMemory> } {
  const ids = new Map<string, StoredMemory>()
  const label = (m: StoredMemory) => {
    let short = [...ids.entries()].find(([, v]) => v.id === m.id)?.[0]
    if (!short) {
      short = `m${ids.size + 1}`
      ids.set(short, m)
    }
    return `[${short}] (${m.kind}, ${day(m.updatedAt)}${m.pinned ? ', pinned' : ''}) ${m.text}`
  }
  const parts = [`Today: ${today}`, '']
  clusters.forEach((g, i) => {
    parts.push(`Group ${i + 1}:`, ...g.map(label), '')
  })
  if (others.length) parts.push('Other memories:', ...others.map(label))
  return { input: parts.join('\n'), ids }
}

export interface CurateReport {
  embedded: number
  merged: number
  deleted: number
}

export async function curateMemories(ctx: HarnessCtx): Promise<CurateReport> {
  const report: CurateReport = { embedded: 0, merged: 0, deleted: 0 }
  const now = ctx.now().getTime()

  // 1. embeddings that failed earlier (Workers AI hiccup, v1 import)
  report.embedded = await backfillEmbeddings(ctx)

  // 2. duplicates, contradictions, stale events
  // Keep automatic cross-chat curation personal. Projects deduplicate within their own scope during saves.
  const all = listMemories(ctx.db, { withEmbeddings: true, projectId: null })
  const clusters = clusterMemories(all)
  const inClusters = new Set(clusters.flat().map((m) => m.id))
  const rest = all.filter((m) => !inClusters.has(m.id))
  // small memory: show everything; large memory: groups plus dated events only
  const others = all.length <= FULL_REVIEW_MAX ? rest : rest.filter((m) => m.kind === 'event').slice(0, MAX_EVENTS)
  if (all.length < 2 || (!clusters.length && !others.length)) return report
  // nothing changed since the last pass (same rows, no edits) and no event can have gone stale: skip the call
  const fingerprint = `${all.length}:${Math.max(...all.map((m) => m.updatedAt))}:${day(now).slice(0, 7)}`
  const state = ctx.kv(KV_NAMESPACE)
  if (state.get<string>(FINGERPRINT_KEY) === fingerprint) return report

  const { input, ids } = buildCurateInput(clusters, others, day(now))
  const raw = await helperJson<Record<string, unknown>>(ctx, {
    feature: 'memory',
    system: CURATE_SYSTEM_PROMPT,
    user: input,
    schemaName: 'memory_curation',
    schema: SCHEMA,
    maxTokens: 1500,
  })
  const applied = applyCuration(ctx, raw, ids, now)
  report.merged = applied.merged
  report.deleted = applied.deleted
  // merged rows lost their embedding with the new text
  if (applied.merged) report.embedded += await backfillEmbeddings(ctx)
  const after = listMemories(ctx.db, { projectId: null })
  if (after.length) state.put(FINGERPRINT_KEY, `${after.length}:${Math.max(...after.map((m) => m.updatedAt))}:${day(now).slice(0, 7)}`)
  return report
}

/** Embeds memories stored without a vector. Returns how many were filled in. */
export async function backfillEmbeddings(ctx: Pick<HarnessCtx, 'db' | 'models'>, limit = 200): Promise<number> {
  const missing = missingEmbeddings(ctx.db, limit)
  let n = 0
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const vecs = await embedSafe(
      ctx.models,
      batch.map((m) => m.text),
    )
    batch.forEach((m, j) => {
      const v = vecs[j]
      if (v) {
        setEmbedding(ctx.db, m.id, v)
        n++
      }
    })
  }
  return n
}

/** Applies curator output; exported for tests. */
export function applyCuration(ctx: Pick<HarnessCtx, 'db'>, raw: unknown, ids: ReadonlyMap<string, StoredMemory>, now: number): { merged: number; deleted: number } {
  let merged = 0
  let deleted = 0
  if (!isRecord(raw)) return { merged, deleted }
  const gone = new Set<Id>()
  const resolve = (v: unknown) => {
    const s = asString(v)?.trim()
    return s ? ids.get(s) : undefined
  }

  for (const item of asArray(raw.merges)) {
    if (!isRecord(item)) continue
    const members = [...new Set(asArray(item.ids).map(resolve).filter((m): m is StoredMemory => !!m && !gone.has(m.id)))]
    const text = normalizeText(asString(item.text) ?? '')
    if (members.length < 2 || text.length < 2 || looksSecret(text)) continue
    const keep = members.find((m) => m.pinned) ?? members[0]!
    updateMemory(ctx.db, keep.id, { text, ...(isMemoryKind(item.kind) ? { kind: item.kind } : {}), embedding: null }, now)
    for (const m of members) {
      if (m.id === keep.id) continue
      if (deleteMemory(ctx.db, m.id)) gone.add(m.id)
    }
    gone.add(keep.id) // no further edits to it in this pass
    merged++
  }
  for (const v of asArray(raw.deletes)) {
    const m = resolve(v)
    if (!m || m.pinned || gone.has(m.id)) continue
    if (deleteMemory(ctx.db, m.id)) {
      gone.add(m.id)
      deleted++
    }
  }
  return { merged, deleted }
}

/** Timer entry point: never throws. */
export async function runCurator(ctx: HarnessCtx): Promise<CurateReport | undefined> {
  try {
    return await curateMemories(ctx)
  } catch (err) {
    warn('memory curator', err)
    return undefined
  }
}
