/**
 * Direct OpenRouter calls for the two things the shared ModelClient contract doesn't expose: the web plugin's raw
 * search results (annotation `content`) and image output (`modalities: ['image','text']`). Everything else goes
 * through ctx.models. Usage is charged to the budget here because these calls bypass the ModelClient.
 */
import { BrainError, type ToolContext } from '../../contracts'
import type { Usage } from '../../../../shared/protocol'

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'

export interface OpenRouterResponse {
  model?: string
  choices?: {
    finish_reason?: string
    message?: {
      content?: string | null
      annotations?: { type: string; url_citation?: { url: string; title?: string; content?: string } }[]
      images?: { type: string; image_url?: { url: string } }[]
    }
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    cost?: number
    is_byok?: boolean
    cost_details?: { upstream_inference_cost?: number }
    completion_tokens_details?: { reasoning_tokens?: number }
  }
  error?: { message?: string; code?: number | string }
}

/**
 * Real spend of a call. With BYOK provider keys (this account has them for Google), OpenRouter reports `cost: 0`
 * (or only its fee / the plugin cost) and the provider bills separately — the model cost is in
 * cost_details.upstream_inference_cost, so add it or the budget undercounts.
 */
export function usageCost(u: NonNullable<OpenRouterResponse['usage']>): number {
  return (u.cost ?? 0) + (u.is_byok ? (u.cost_details?.upstream_inference_cost ?? 0) : 0)
}

export async function openRouterChat(
  ctx: Pick<ToolContext, 'env' | 'signal' | 'chargeUsage'>,
  feature: string,
  body: Record<string, unknown>,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<OpenRouterResponse> {
  if (!ctx.env.OPENROUTER_API_KEY) throw new BrainError('provider_error', 'OPENROUTER_API_KEY is not set on the Brain', false, 500)
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 60_000)
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout
  let res: Response
  try {
    res = await (opts.fetchImpl ?? fetch)(ENDPOINT, {
      method: 'POST',
      signal,
      headers: {
        authorization: `Bearer ${ctx.env.OPENROUTER_API_KEY}`,
        'content-type': 'application/json',
        'http-referer': 'https://pocketmind.app',
        'x-title': 'PocketMind Brain',
      },
      body: JSON.stringify({ ...body, usage: { include: true } }),
    })
  } catch (e) {
    if (ctx.signal?.aborted) throw new BrainError('cancelled', 'Cancelled', false, 499)
    if (timeout.aborted) throw new BrainError('provider_error', `OpenRouter timed out (${feature})`, true, 504)
    throw new BrainError('provider_error', `OpenRouter unreachable: ${(e as Error).message}`, true, 502)
  }
  const json = (await res.json().catch(() => ({}))) as OpenRouterResponse
  if (!res.ok || json.error) {
    const msg = json.error?.message ?? `HTTP ${res.status}`
    const code = res.status === 429 ? 'rate_limited' : res.status === 402 ? 'budget_exceeded' : 'provider_error'
    throw new BrainError(code, `OpenRouter (${feature}): ${msg}`, res.status === 429 || res.status >= 500, res.status || 502)
  }
  if (json.usage) {
    const usage: Usage = {
      inputTokens: json.usage.prompt_tokens ?? 0,
      outputTokens: json.usage.completion_tokens ?? 0,
      reasoningTokens: json.usage.completion_tokens_details?.reasoning_tokens,
      costUsd: usageCost(json.usage),
    }
    ctx.chargeUsage(feature, json.model ?? String(body.model), usage)
  }
  return json
}
