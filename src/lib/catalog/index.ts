// CONTRACT STUB — owned by the Providers agent. Keep these exported signatures exactly.
import type { ApiKeys, ModelInfo } from '../types'

export interface ModelsState {
  /** all models from configured providers, enriched; sorted by provider then name */
  models: ModelInfo[]
  loading: boolean
  /** per-provider failures from the last refresh, e.g. { openai: 'Invalid key' } */
  errors: Partial<Record<string, string>>
  refresh(): Promise<void>
}

/** Live model catalog from IndexedDB; triggers a background refresh when stale (>6h) or keys changed. */
export function useModels(): ModelsState {
  throw new Error('not implemented')
}

/** Live lookup of one model by key. */
export function useModel(_key: string | undefined): ModelInfo | undefined {
  throw new Error('not implemented')
}

/** Fetch every configured provider, enrich with OpenRouter public metadata, persist to db.models. */
export async function refreshCatalog(_keys: ApiKeys): Promise<ModelInfo[]> {
  throw new Error('not implemented')
}

/** Best cheap, fast, text-capable chat model for background tasks (titles, memory). */
export function pickHelperModel(_models: ModelInfo[]): ModelInfo | undefined {
  throw new Error('not implemented')
}

/** Get one model from the cached catalog (non-hook). */
export async function getModel(_key: string): Promise<ModelInfo | undefined> {
  throw new Error('not implemented')
}
