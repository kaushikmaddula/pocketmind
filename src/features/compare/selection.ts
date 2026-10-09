import type { ApiKeys, ModelInfo } from '@/lib/types'

export const MIN_SLOTS = 2
export const MAX_SLOTS = 4

const STORAGE_KEY = 'pocketmind.compare.models'

/** Chat models whose provider key is configured. */
export function isComparable(model: Pick<ModelInfo, 'kind' | 'provider'>, keys: ApiKeys): boolean {
  return model.kind === 'chat' && !!keys[model.provider]?.trim()
}

export interface InitialPickInput {
  models: ModelInfo[]
  keys: ApiKeys
  /** last selection (model keys), restored from storage */
  saved?: string[]
  favorites: string[]
  recents: string[]
  defaultKey?: string
}

/**
 * Restores the saved selection when at least two of its models are still usable; otherwise tops it up with
 * favorites, recents, the default model, then the first catalog models (one per provider first). Distinct.
 */
export function pickInitialModels(input: InitialPickInput, count = MIN_SLOTS): ModelInfo[] {
  const usable = input.models.filter((m) => isComparable(m, input.keys))
  const byKey = new Map(usable.map((m) => [m.key, m]))
  const out: ModelInfo[] = []
  const add = (key: string | undefined) => {
    const m = key ? byKey.get(key) : undefined
    if (m && out.length < MAX_SLOTS && !out.includes(m)) out.push(m)
  }

  for (const key of input.saved ?? []) add(key)
  if (out.length >= MIN_SLOTS) return out

  const target = Math.min(Math.max(count, MIN_SLOTS), MAX_SLOTS)
  for (const key of [...input.favorites, ...input.recents, input.defaultKey]) {
    if (out.length >= target) return out
    add(key)
  }

  const textModels = usable.filter((m) => m.outputModalities.includes('text'))
  for (const m of textModels) {
    if (out.length >= target) return out
    if (!out.some((o) => o.provider === m.provider)) out.push(m)
  }
  for (const m of [...textModels, ...usable]) {
    if (out.length >= target) return out
    if (!out.includes(m)) out.push(m)
  }
  return out
}

export function loadSavedSelection(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string').slice(0, MAX_SLOTS) : []
  } catch {
    return []
  }
}

export function saveSelection(keys: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys.slice(0, MAX_SLOTS)))
  } catch {
    // storage full or blocked (private mode): the selection just won't persist
  }
}
