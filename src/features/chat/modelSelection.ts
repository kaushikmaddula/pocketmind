import { PROVIDER_IDS, PROVIDERS, type ModelInfo, type ProviderId, type Settings, type Usage } from '@/lib/types'

/** New chat model: default → most recent (still available) → first chat model. */
export function pickDefaultModelKey(
  settings: Pick<Settings, 'defaultModelKey' | 'recentModelKeys'>,
  models: Pick<ModelInfo, 'key' | 'kind'>[],
): string | undefined {
  const available = (key: string | undefined) => !!key && models.some((m) => m.key === key)
  if (available(settings.defaultModelKey)) return settings.defaultModelKey
  const recent = settings.recentModelKeys.find(available)
  if (recent) return recent
  return (models.find((m) => m.kind === 'chat') ?? models[0])?.key
}

/** "openai:gpt-4o" → "openai" */
export function providerOfKey(key: string | undefined): ProviderId | undefined {
  const prefix = key?.slice(0, key.indexOf(':'))
  return PROVIDER_IDS.find((p) => p === prefix)
}

export function providerName(provider: ProviderId | undefined): string {
  return provider ? PROVIDERS[provider].name : 'the provider'
}

/** "OpenAI: GPT-4o" → "GPT-4o"; falls back to the id part of the key. */
export function shortModelName(model: Pick<ModelInfo, 'name'> | undefined, key?: string): string {
  if (model?.name) return model.name.replace(/^[^:]{1,40}:\s+/, '')
  if (!key) return 'Unknown model'
  const id = key.slice(key.indexOf(':') + 1)
  return id.slice(id.lastIndexOf('/') + 1) || id
}

/** Fills in costUsd from catalog pricing when the provider didn't report it. */
export function withCost(
  usage: Usage | undefined,
  model: Pick<ModelInfo, 'pricing' | 'free' | 'kind'>,
  imageCount = 0,
): Usage | undefined {
  if (usage?.costUsd !== undefined) return usage
  if (model.free) return { ...usage, costUsd: 0 }
  const p = model.pricing
  if (!p) return usage
  if (model.kind === 'image' && p.perImage !== undefined && imageCount > 0) return { ...usage, costUsd: p.perImage * imageCount }
  if (!usage || p.inputPerMTok === undefined || p.outputPerMTok === undefined) return usage
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) return usage
  return {
    ...usage,
    costUsd: ((usage.inputTokens ?? 0) * p.inputPerMTok + (usage.outputTokens ?? 0) * p.outputPerMTok) / 1_000_000,
  }
}
