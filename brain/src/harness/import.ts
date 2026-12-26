/**
 * Imports v1 memories from a PocketMind web backup (src/lib/backup.ts). Both formats are accepted:
 *   BackupFile    { app: 'pocketmind', version: 1, memories: Memory[] … }
 *   BackupPayload { app: 'pocketmind', schemaVersion, tables: { memories: Memory[] … } }
 * v1 memories are untyped strings; each gets a guessed kind. Duplicates of existing memories are skipped.
 */
import type { ImportResult } from '../../../shared/protocol'
import type { RouteContext } from '../contracts'
import { embedSafe } from './memory/embed'
import { backfillEmbeddings } from './memory/curate'
import { cleanMemoryText, findNearDuplicate } from './memory/save'
import { findByKey, guessKind, insertMemory, listMemories } from './memory/store'
import { asArray, asString, isRecord } from './text'

export interface V1Memory {
  text: string
  conversationId?: string
  createdAt?: number
  updatedAt?: number
}

/** Pulls v1 memory rows out of either backup format. */
export function v1Memories(backup: unknown): V1Memory[] {
  if (!isRecord(backup)) return []
  const rows = Array.isArray(backup.memories) ? backup.memories : isRecord(backup.tables) ? asArray(backup.tables.memories) : []
  const out: V1Memory[] = []
  for (const r of rows) {
    if (!isRecord(r)) continue
    const text = asString(r.text)?.trim()
    if (!text) continue
    out.push({
      text,
      ...(asString(r.conversationId) ? { conversationId: asString(r.conversationId)! } : {}),
      ...(typeof r.createdAt === 'number' ? { createdAt: r.createdAt } : {}),
      ...(typeof r.updatedAt === 'number' ? { updatedAt: r.updatedAt } : {}),
    })
  }
  return out
}

const BATCH = 50

export async function importV1Memories(backup: unknown, ctx: Pick<RouteContext, 'db' | 'models' | 'now'>): Promise<Partial<ImportResult>> {
  const rows = v1Memories(backup)
  if (!rows.length) return { memories: 0 }
  const now = ctx.now().getTime()
  const all = listMemories(ctx.db, { withEmbeddings: true, projectId: null })
  let imported = 0
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    const vecs = await embedSafe(
      ctx.models,
      batch.map((r) => r.text),
    )
    batch.forEach((r, j) => {
      let text: string
      try {
        text = cleanMemoryText(r.text)
      } catch {
        return // secret-looking or empty
      }
      if (findByKey(ctx.db, text) || findNearDuplicate(all, vecs[j])) return
      const created = insertMemory(
        ctx.db,
        {
          text,
          kind: guessKind(text),
          source: 'import',
          ...(r.conversationId ? { sourceConversationId: r.conversationId } : {}),
          ...(vecs[j] ? { embedding: vecs[j] } : {}),
          createdAt: r.createdAt ?? now,
          updatedAt: r.updatedAt ?? r.createdAt ?? now,
        },
        now,
      )
      all.push(created)
      imported++
    })
  }
  // embeddings that failed during import are retried now (and again by the daily curator)
  await backfillEmbeddings(ctx).catch(() => 0)
  return { memories: imported }
}
