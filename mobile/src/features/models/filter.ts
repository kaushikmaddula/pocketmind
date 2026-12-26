import type { ModelInfo } from '@shared/protocol'

export type ModelFilter = 'all' | 'vision' | 'tools' | 'reasoning' | 'image' | 'cheap'

export const FILTERS: { value: ModelFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'reasoning', label: 'Reasoning' },
  { value: 'vision', label: 'Vision' },
  { value: 'tools', label: 'Tools' },
  { value: 'image', label: 'Makes images' },
  { value: 'cheap', label: 'Under $1/M' },
]

/** Search by name, id or provider; filter by capability; sorted provider → name. */
export function filterModels(models: readonly ModelInfo[], query: string, filter: ModelFilter): ModelInfo[] {
  const q = query.trim().toLowerCase()
  return models
    .filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q))
    .filter((m) => {
      switch (filter) {
        case 'vision':
          return m.inputModalities.includes('image')
        case 'tools':
          return m.supportsTools
        case 'reasoning':
          return m.supportsReasoning
        case 'image':
          return m.outputModalities.includes('image')
        case 'cheap':
          return m.pricing.input < 1
        default:
          return true
      }
    })
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name))
}

export function formatContext(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`
}

export function formatPrice(m: ModelInfo): string {
  const f = (v: number) => (v < 1 ? `$${v.toFixed(2)}` : `$${v % 1 ? v.toFixed(2) : v}`)
  return `${f(m.pricing.input)} / ${f(m.pricing.output)} per M`
}

/** Toggle an id in a multi-select, respecting the max. */
export function toggleSelection(selected: readonly string[], id: string, max: number): string[] {
  if (selected.includes(id)) return selected.filter((x) => x !== id)
  if (selected.length >= max) return [...selected]
  return [...selected, id]
}
