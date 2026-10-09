import type { ModelInfo, ModelPricing, Usage } from './types'

/** List pricing plus prompt-cache rates (USD per 1M tokens) when the provider publishes them. */
export interface CachePricing extends ModelPricing {
  /** input tokens read from the prompt cache */
  cacheReadPerMTok?: number
  /** input tokens written to the prompt cache (Anthropic, GPT-5.6+) */
  cacheWritePerMTok?: number
}

/** Usage plus prompt-cache counts; both are part of (not added to) `inputTokens`. */
export interface CacheUsage extends Usage {
  cachedInputTokens?: number
  cacheWriteTokens?: number
}

function round(n: number): number {
  return Math.round(n * 1e10) / 1e10
}

/** Input cost in USD × 1e6: cached reads and cache writes use their own rates when known, else the input rate. */
function inputCostMicros(pricing: CachePricing, usage: CacheUsage, input: number): number {
  const base = pricing.inputPerMTok ?? 0
  const cached = Math.min(usage.cachedInputTokens ?? 0, input)
  const written = Math.min(usage.cacheWriteTokens ?? 0, input - cached)
  return (input - cached - written) * base + cached * (pricing.cacheReadPerMTok ?? base) + written * (pricing.cacheWritePerMTok ?? base)
}

/**
 * USD cost of a request from the model's list pricing. Image models use `perImage` when known,
 * otherwise tokens. Undefined when pricing (or usage) needed for the calculation is unknown.
 */
export function computeCost(
  model: Pick<ModelInfo, 'pricing' | 'free'>,
  usage: CacheUsage,
  imageCount = 0,
): number | undefined {
  if (model.free) return 0
  const pricing: CachePricing | undefined = model.pricing
  if (!pricing) return undefined
  if (imageCount > 0 && pricing.perImage !== undefined) return round(pricing.perImage * imageCount)
  const input = usage.inputTokens
  const output = usage.outputTokens
  if (input === undefined && output === undefined) return undefined
  if (input && pricing.inputPerMTok === undefined) return undefined
  if (output && pricing.outputPerMTok === undefined) return undefined
  return round((inputCostMicros(pricing, usage, input ?? 0) + (output ?? 0) * (pricing.outputPerMTok ?? 0)) / 1e6)
}

/**
 * Fills `costUsd`: provider-reported cost wins, otherwise computed from list pricing plus
 * `feesUsd` (per-call tool fees such as web search, which token pricing doesn't cover).
 */
export function withCost(
  model: Pick<ModelInfo, 'pricing' | 'free'>,
  usage: CacheUsage,
  providerCostUsd?: number,
  imageCount = 0,
  feesUsd = 0,
): CacheUsage {
  const computed = computeCost(model, usage, imageCount)
  const costUsd = providerCostUsd ?? (computed === undefined ? undefined : round(computed + feesUsd))
  return costUsd === undefined ? usage : { ...usage, costUsd }
}

const SUMMED = ['inputTokens', 'outputTokens', 'reasoningTokens', 'cachedInputTokens', 'cacheWriteTokens', 'costUsd'] as const

/** Sums token counts and costs (e.g. for a whole chat). A field is undefined only if no entry had it. */
export function sumUsage(usages: (CacheUsage | undefined)[]): CacheUsage {
  const total: CacheUsage = {}
  for (const u of usages) {
    if (!u) continue
    for (const k of SUMMED) {
      const v = u[k]
      if (v !== undefined) total[k] = k === 'costUsd' ? round((total[k] ?? 0) + v) : (total[k] ?? 0) + v
    }
  }
  return total
}
