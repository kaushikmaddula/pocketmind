import { fnv1a } from '@/lib/providers/hash'
import { PROVIDER_IDS, type ApiKeys, type ProviderId } from '@/lib/types'

/** One-way digest of the configured keys. `exclude` blanks providers (e.g. ones whose refresh failed). */
export function fingerprintKeys(keys: ApiKeys, exclude: ProviderId[] = []): string {
  const parts = PROVIDER_IDS.map((p) => {
    const key = exclude.includes(p) ? '' : (keys[p]?.trim() ?? '')
    return `${p}=${key}`
  })
  return fnv1a(parts.join('\n'))
}

export function configuredProviderIds(keys: ApiKeys): ProviderId[] {
  return PROVIDER_IDS.filter((p) => !!keys[p]?.trim())
}
