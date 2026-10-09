import type { ModelInfo, Usage } from './types'

function round(n: number): number {
  return Math.round(n * 1e10) / 1e10
}

/**
 * USD cost of a request from the model's list pricing. Image models use `perImage` when known,
 * otherwise tokens. Undefined when pricing (or usage) needed for the calculation is unknown.
 */
export function computeCost(
  model: Pick<ModelInfo, 'pricing' | 'free'>,
  usage: Usage,
  imageCount = 0,
): number | undefined {
  if (model.free) return 0
  const pricing = model.pricing
  if (!pricing) return undefined
  if (imageCount > 0 && pricing.perImage !== undefined) return round(pricing.perImage * imageCount)
  const input = usage.inputTokens
  const output = usage.outputTokens
  if (input === undefined && output === undefined) return undefined
  if (input && pricing.inputPerMTok === undefined) return undefined
  if (output && pricing.outputPerMTok === undefined) return undefined
  return round(((input ?? 0) * (pricing.inputPerMTok ?? 0) + (output ?? 0) * (pricing.outputPerMTok ?? 0)) / 1e6)
}

/**
 * Fills `costUsd`: provider-reported cost wins, otherwise computed from list pricing plus
 * `feesUsd` (per-call tool fees such as web search, which token pricing doesn't cover).
 */
export function withCost(
  model: Pick<ModelInfo, 'pricing' | 'free'>,
  usage: Usage,
  providerCostUsd?: number,
  imageCount = 0,
  feesUsd = 0,
): Usage {
  const computed = computeCost(model, usage, imageCount)
  const costUsd = providerCostUsd ?? (computed === undefined ? undefined : round(computed + feesUsd))
  return costUsd === undefined ? usage : { ...usage, costUsd }
}

/** Sums token counts and costs (e.g. for a whole chat). A field is undefined only if no entry had it. */
export function sumUsage(usages: (Usage | undefined)[]): Usage {
  const total: Usage = {}
  for (const u of usages) {
    if (!u) continue
    for (const k of ['inputTokens', 'outputTokens', 'reasoningTokens', 'costUsd'] as const) {
      const v = u[k]
      if (v !== undefined) total[k] = k === 'costUsd' ? round((total[k] ?? 0) + v) : (total[k] ?? 0) + v
    }
  }
  return total
}
