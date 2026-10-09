import { PROVIDER_IDS, PROVIDERS, type ModelInfo } from '@/lib/types'

export type ModelFilter = 'imageIn' | 'fileIn' | 'reasoning' | 'imageOut' | 'free'

export const MODEL_FILTERS: { id: ModelFilter; label: string }[] = [
  { id: 'imageIn', label: 'Images in' },
  { id: 'fileIn', label: 'PDF in' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'imageOut', label: 'Image out' },
  { id: 'free', label: 'Free' },
]

export function isFreeModel(m: ModelInfo): boolean {
  if (m.free) return true
  const p = m.pricing
  return !!p && p.inputPerMTok === 0 && p.outputPerMTok === 0 && !p.perImage
}

const tests: Record<ModelFilter, (m: ModelInfo) => boolean> = {
  imageIn: (m) => m.inputModalities.includes('image'),
  fileIn: (m) => m.inputModalities.includes('file'),
  reasoning: (m) => m.supportsReasoning,
  imageOut: (m) => m.outputModalities.includes('image'),
  free: isFreeModel,
}

const haystacks = new WeakMap<ModelInfo, string>()

function haystack(m: ModelInfo): string {
  let h = haystacks.get(m)
  if (h === undefined) {
    h = `${m.name} ${m.id} ${PROVIDERS[m.provider].name}`.toLowerCase()
    haystacks.set(m, h)
  }
  return h
}

/** Every whitespace-separated term must appear in the name, id or provider; every filter must pass. */
export function filterModels(models: ModelInfo[], query: string, filters: readonly ModelFilter[]): ModelInfo[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length && !filters.length) return models
  const checks = filters.map((f) => tests[f])
  return models.filter((m) => {
    for (const check of checks) if (!check(m)) return false
    const h = haystack(m)
    for (const t of terms) if (!h.includes(t)) return false
    return true
  })
}

export interface ModelSection {
  id: string
  title: string
  models: ModelInfo[]
  /** set by limitRows when models was truncated */
  total?: number
}

/** Caps the total number of rows across sections (used for a fast first paint). */
export function limitRows(sections: ModelSection[], max: number): ModelSection[] {
  const out: ModelSection[] = []
  let left = max
  for (const s of sections) {
    if (left <= 0) break
    out.push(s.models.length <= left ? s : { ...s, models: s.models.slice(0, left), total: s.models.length })
    left -= s.models.length
  }
  return out
}

/**
 * Favorites and Recent sections only appear when not searching/filtering; search results are grouped by provider only
 * so each model appears once.
 */
export function buildSections({
  models,
  query,
  filters,
  favoriteKeys,
  recentKeys,
}: {
  models: ModelInfo[]
  query: string
  filters: readonly ModelFilter[]
  favoriteKeys: readonly string[]
  recentKeys: readonly string[]
}): ModelSection[] {
  const matched = filterModels(models, query, filters)
  const sections: ModelSection[] = []
  const searching = !!query.trim() || filters.length > 0

  if (!searching) {
    const byKey = new Map(models.map((m) => [m.key, m]))
    const pick = (keys: readonly string[]) => keys.map((k) => byKey.get(k)).filter((m): m is ModelInfo => !!m)
    const favorites = pick(favoriteKeys)
    const favoriteSet = new Set(favoriteKeys)
    const recent = pick(recentKeys.filter((k) => !favoriteSet.has(k)))
    if (favorites.length) sections.push({ id: 'favorites', title: 'Favorites', models: favorites })
    if (recent.length) sections.push({ id: 'recent', title: 'Recent', models: recent })
  }

  for (const p of PROVIDER_IDS) {
    const list = matched.filter((m) => m.provider === p)
    if (list.length) sections.push({ id: p, title: PROVIDERS[p].name, models: list })
  }
  return sections
}
