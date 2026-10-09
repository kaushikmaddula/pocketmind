// CONTRACT — owned by the Providers agent. Keep these exported signatures exactly.
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { db } from '../db'
import { getSettings, useSettings } from '../settings'
import type { ApiKeys, ModelInfo } from '../types'
import { scheduleIdleRefresh } from './autoRefresh'
import { configuredProviderIds, fingerprintKeys } from './fingerprint'
import { getCatalogStatus, isCatalogStale, sortModels, startRefresh, subscribeCatalogStatus } from './refresh'

/** Best cheap, fast, text-capable chat model for background tasks (titles, memory). */
export { pickHelperModel } from './helper'
export { sortModels } from './refresh'

export interface ModelsState {
  /** all models from configured providers, enriched; sorted by provider then name */
  models: ModelInfo[]
  loading: boolean
  /** per-provider failures from the last refresh, e.g. { openai: 'Invalid key' } */
  errors: Partial<Record<string, string>>
  refresh(): Promise<void>
}

/** Don't auto-retry the same keys more often than this after a failed/partial refresh. */
const AUTO_RETRY_MS = 60_000
let lastAuto: { fingerprint: string; at: number } | undefined

/**
 * Live model catalog from IndexedDB; triggers a background refresh when stale (>6h) or keys changed.
 * With models already cached the refresh waits for idle time (and for any streaming reply) so it never
 * competes with the first message; an empty catalog is fetched right away.
 */
export function useModels(): ModelsState {
  const settings = useSettings()
  const rows = useLiveQuery(() => db.models.toArray(), [])
  const meta = useLiveQuery(async () => (await db.meta.get('catalog')) ?? null, [])
  const status = useSyncExternalStore(subscribeCatalogStatus, getCatalogStatus, getCatalogStatus)

  const keys = settings?.keys
  const fingerprint = keys ? fingerprintKeys(keys) : undefined
  const metaState = meta === undefined ? 'loading' : meta === null ? 'none' : `${meta.fetchedAt}:${meta.keysFingerprint}`
  const providers = keys ? configuredProviderIds(keys).join(',') : ''
  const cached = rows === undefined ? undefined : rows.length > 0

  useEffect(() => {
    if (!keys || fingerprint === undefined || meta === undefined || cached === undefined) return
    if (!isCatalogStale(meta, fingerprint)) return
    const now = Date.now()
    if (lastAuto?.fingerprint === fingerprint && now - lastAuto.at < AUTO_RETRY_MS) return
    lastAuto = { fingerprint, at: now }
    if (cached) scheduleIdleRefresh()
    else startRefresh(keys).catch(() => undefined)
    // keys/meta are represented by fingerprint/metaState
  }, [fingerprint, metaState, cached])

  const models = useMemo(() => {
    const active = new Set(providers.split(','))
    return sortModels((rows ?? []).filter((m) => active.has(m.provider)))
  }, [rows, providers])

  const refresh = useCallback(async () => {
    const { keys: current } = await getSettings()
    await startRefresh(current)
  }, [])

  return {
    models,
    loading: status.loading || rows === undefined || settings === undefined,
    errors: status.errors,
    refresh,
  }
}

/** Live lookup of one model by key. */
export function useModel(key: string | undefined): ModelInfo | undefined {
  return useLiveQuery(() => (key ? db.models.get(key) : undefined), [key])
}

/** Fetch every configured provider, enrich with OpenRouter public metadata, persist to db.models. */
export async function refreshCatalog(keys: ApiKeys): Promise<ModelInfo[]> {
  return startRefresh(keys)
}

/** Get one model from the cached catalog (non-hook). */
export async function getModel(key: string): Promise<ModelInfo | undefined> {
  return db.models.get(key)
}
