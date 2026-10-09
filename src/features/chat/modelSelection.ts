import { computeCost } from '@/lib/cost'
import { PROVIDER_IDS, PROVIDERS, type ModelInfo, type ProviderId, type ReasoningEffort, type Settings, type Usage } from '@/lib/types'

const EFFORT_LEVELS: Exclude<ReasoningEffort, 'default'>[] = ['low', 'medium', 'high']

/** Levels the model accepts (always led by 'default'). */
export function effortOptions(model: Pick<ModelInfo, 'reasoningEfforts'> | undefined): ReasoningEffort[] {
  const allowed = model?.reasoningEfforts
  return ['default', ...EFFORT_LEVELS.filter((level) => !allowed || allowed.includes(level))]
}

/** The chat's effort if this model supports it, else undefined (provider default). */
export function effectiveEffort(
  model: Pick<ModelInfo, 'supportsReasoning' | 'reasoningEfforts'>,
  effort: ReasoningEffort | undefined,
): ReasoningEffort | undefined {
  if (!model.supportsReasoning || !effort) return undefined
  return effortOptions(model).includes(effort) ? effort : undefined
}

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
  // cache-aware: cached reads / cache writes are billed at their own rates when the catalog has them
  const costUsd = computeCost(model, usage)
  return costUsd === undefined ? usage : { ...usage, costUsd }
}
