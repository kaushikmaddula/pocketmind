import { requestJson } from '@/lib/providers/http'
import { OPENROUTER_BASE, type OpenRouterRawModel } from '@/lib/providers/openrouter'
import { buildOpenRouterIndex, type OpenRouterIndex } from './enrich'

let memo: Promise<OpenRouterIndex> | undefined

/** OpenRouter's public catalog (no key), fetched once per session. Failures aren't cached. */
export function getPublicOpenRouterIndex(): Promise<OpenRouterIndex> {
  memo ??= requestJson<{ data?: OpenRouterRawModel[] }>(
    'openrouter',
    `${OPENROUTER_BASE}/models?output_modalities=text,image`,
  )
    .then((res) => buildOpenRouterIndex(Array.isArray(res.data) ? res.data : []))
    .catch((err: unknown) => {
      memo = undefined
      throw err
    })
  return memo
}

export function resetPublicCatalogCache(): void {
  memo = undefined
}
