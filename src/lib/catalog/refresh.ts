import { db } from '@/lib/db'
import { toProviderError } from '@/lib/providers/errors'
import { finalizeModel, listDraftModels } from '@/lib/providers/listing'
import { PROVIDER_IDS, type ApiKeys, type ModelInfo, type ProviderId } from '@/lib/types'
import { enrichDraft, type OpenRouterIndex } from './enrich'
import { configuredProviderIds, fingerprintKeys } from './fingerprint'
import { getPublicOpenRouterIndex } from './publicCatalog'

export const STALE_MS = 6 * 60 * 60 * 1000

export function sortModels(models: ModelInfo[]): ModelInfo[] {
  return [...models].sort(
    (a, b) =>
      PROVIDER_IDS.indexOf(a.provider) - PROVIDER_IDS.indexOf(b.provider) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) ||
      a.id.localeCompare(b.id),
  )
}

export interface CatalogStatus {
  loading: boolean
  errors: Partial<Record<string, string>>
}

let status: CatalogStatus = { loading: false, errors: {} }
const listeners = new Set<() => void>()

export function getCatalogStatus(): CatalogStatus {
  return status
}

export function subscribeCatalogStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function setStatus(patch: Partial<CatalogStatus>): void {
  status = { ...status, ...patch }
  for (const l of listeners) l()
}

type ProviderResult = { provider: ProviderId; ok: true; models: ModelInfo[] } | { provider: ProviderId; ok: false; error: string }

async function fetchProvider(provider: ProviderId, apiKey: string, index: Promise<OpenRouterIndex>): Promise<ProviderResult> {
  try {
    const drafts = await listDraftModels(provider, apiKey)
    const idx = provider === 'openrouter' ? new Map() : await index
    return { provider, ok: true, models: drafts.map((d) => finalizeModel(enrichDraft(d, idx))) }
  } catch (err) {
    return { provider, ok: false, error: toProviderError(provider, err).message }
  }
}

async function runRefresh(keys: ApiKeys): Promise<ModelInfo[]> {
  const configured = configuredProviderIds(keys)
  const index: Promise<OpenRouterIndex> = configured.some((p) => p !== 'openrouter')
    ? getPublicOpenRouterIndex().catch(() => new Map())
    : Promise.resolve(new Map())
  const results = await Promise.all(configured.map((p) => fetchProvider(p, keys[p]!.trim(), index)))
  const succeeded = results.filter((r): r is Extract<ProviderResult, { ok: true }> => r.ok)
  const failed = results.filter((r): r is Extract<ProviderResult, { ok: false }> => !r.ok)

  await db.transaction('rw', db.models, db.meta, async () => {
    if (succeeded.length) await db.models.where('provider').anyOf(succeeded.map((r) => r.provider)).delete()
    await db.models.filter((m) => !configured.includes(m.provider)).delete()
    await db.models.bulkPut(succeeded.flatMap((r) => r.models))
    if (succeeded.length || !configured.length) {
      // Failed providers are left out of the fingerprint so the next mount retries them.
      await db.meta.put({
        id: 'catalog',
        fetchedAt: Date.now(),
        keysFingerprint: fingerprintKeys(keys, failed.map((r) => r.provider)),
      })
    }
  })

  setStatus({ errors: Object.fromEntries(failed.map((r) => [r.provider, r.error])) })
  const rows = await db.models.toArray()
  return sortModels(rows.filter((m) => configured.includes(m.provider)))
}

let inflight: { fingerprint: string; promise: Promise<ModelInfo[]> } | undefined
let queue: Promise<unknown> = Promise.resolve()

/** Deduped: concurrent calls with the same keys share one refresh; refreshes for different keys run in order. */
export function startRefresh(keys: ApiKeys): Promise<ModelInfo[]> {
  const fingerprint = fingerprintKeys(keys)
  if (inflight?.fingerprint === fingerprint) return inflight.promise
  const promise = queue.catch(() => undefined).then(() => runRefresh(keys))
  const entry = { fingerprint, promise }
  inflight = entry
  queue = promise
  setStatus({ loading: true })
  promise
    .finally(() => {
      if (inflight === entry) {
        inflight = undefined
        setStatus({ loading: false })
      }
    })
    .catch(() => undefined)
  return promise
}

export function isCatalogStale(meta: { fetchedAt: number; keysFingerprint: string } | null, fingerprint: string, now = Date.now()): boolean {
  return !meta || meta.keysFingerprint !== fingerprint || now - meta.fetchedAt > STALE_MS
}
