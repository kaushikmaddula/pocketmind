import { withCost } from '@/lib/cost'
import type { ModelInfo, ModelPricing, RoutingPreference, Usage } from '@/lib/types'
import { streamChatCompletions, toCompatMessages } from './chatCompletions'
import { base64ToBlob } from './encoding'
import { ProviderError } from './errors'
import { jsonHeaders, requestJson } from './http'
import { addCacheBreakpoints, needsCacheBreakpoints, promptCacheKey } from './promptCache'
import type { ChatRequest, ChatResult, KeyValidation, StreamCallbacks } from './types'
import { isObj, num, reasoningEffortFor, roundNum, toModalities, type Json } from './util'

export const OPENROUTER_BASE = 'https://openrouter.ai/api/v1'
const LIST_QUERY = 'output_modalities=text,image'

export interface OpenRouterRawModel {
  id: string
  name?: string
  description?: string
  created?: number
  context_length?: number | null
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  pricing?: Record<string, string | number | null | undefined>
  supported_parameters?: string[]
  top_provider?: { context_length?: number | null } | null
}

export function openRouterHeaders(apiKey: string): Record<string, string> {
  const headers = jsonHeaders(apiKey, { 'X-Title': 'PocketMind' })
  const origin = typeof location !== 'undefined' ? location.origin : undefined
  if (origin && origin !== 'null') headers['HTTP-Referer'] = origin
  return headers
}

/** OpenRouter prices are USD per token as strings; negative means "dynamic/unknown" (e.g. openrouter/auto). */
export function perMTok(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  if (!Number.isFinite(n) || n < 0) return undefined
  return roundNum(n * 1e6)
}

export function normalizeOpenRouterModel(raw: OpenRouterRawModel): ModelInfo | undefined {
  const id = raw.id
  // `~vendor/...-latest` aliases duplicate real entries; `:batch` entries only work through the Batch API.
  if (!id || id.startsWith('~') || id.endsWith(':batch')) return undefined
  const output = toModalities(raw.architecture?.output_modalities)
  if (!output.includes('text') && !output.includes('image')) return undefined
  const kind = output.includes('text') ? 'chat' : 'image'
  const p = raw.pricing ?? {}
  const inputPerMTok = perMTok(p.prompt)
  const imageOut = perMTok(p.image_output)
  const outputPerMTok = kind === 'image' ? (imageOut || perMTok(p.completion)) : perMTok(p.completion)
  const cacheRead = perMTok(p.input_cache_read)
  const cacheWrite = perMTok(p.input_cache_write)
  const pricing: ModelPricing = {}
  if (inputPerMTok !== undefined) pricing.inputPerMTok = inputPerMTok
  if (outputPerMTok !== undefined) pricing.outputPerMTok = outputPerMTok
  if (cacheRead !== undefined && inputPerMTok !== undefined) pricing.cacheReadPerMTok = cacheRead
  if (cacheWrite !== undefined && inputPerMTok !== undefined) pricing.cacheWritePerMTok = cacheWrite
  const params = raw.supported_parameters ?? []
  const free =
    id.endsWith(':free') ||
    (inputPerMTok === 0 && perMTok(p.completion) === 0 && !imageOut && !perMTok(p.request))
  const model: ModelInfo = {
    key: `openrouter:${id}`,
    provider: 'openrouter',
    id,
    name: raw.name || id,
    inputModalities: toModalities(raw.architecture?.input_modalities),
    outputModalities: output,
    supportsReasoning: params.includes('reasoning') || params.includes('include_reasoning'),
    supportsTools: params.includes('tools'),
    // The `web` plugin grounds any model (native search where available, otherwise Exa).
    supportsWebSearch: kind === 'chat' && !id.endsWith(':online'),
    kind,
    free,
  }
  if (raw.description) model.description = raw.description
  const context = raw.context_length ?? raw.top_provider?.context_length
  if (context) model.contextLength = context
  if (Object.keys(pricing).length) model.pricing = pricing
  if (raw.created) model.createdAt = raw.created
  return model
}

export function normalizeOpenRouterModels(list: unknown): ModelInfo[] {
  if (!Array.isArray(list)) return []
  const out = new Map<string, ModelInfo>()
  for (const raw of list) {
    if (!isObj(raw) || typeof raw.id !== 'string') continue
    const m = normalizeOpenRouterModel(raw as unknown as OpenRouterRawModel)
    if (m && !out.has(m.key)) out.set(m.key, m)
  }
  return [...out.values()]
}

export async function listOpenRouterModels(apiKey: string): Promise<ModelInfo[]> {
  const headers = openRouterHeaders(apiKey)
  let res: { data?: unknown }
  try {
    // /models/user honors the key's provider, privacy and guardrail settings.
    res = await requestJson<{ data?: unknown }>('openrouter', `${OPENROUTER_BASE}/models/user?${LIST_QUERY}`, { headers })
  } catch (err) {
    if (err instanceof ProviderError && ['invalid_key', 'network', 'aborted', 'insufficient_credits'].includes(err.code)) throw err
    res = await requestJson<{ data?: unknown }>('openrouter', `${OPENROUTER_BASE}/models?${LIST_QUERY}`, { headers })
  }
  return normalizeOpenRouterModels(res.data)
}

/** `provider.sort` per routing preference; 'balanced' keeps OpenRouter's default price-weighted load balancing. */
const ROUTING_SORT: Record<RoutingPreference, 'latency' | 'price' | undefined> = {
  fastest: 'latency',
  balanced: undefined,
  cheapest: 'price',
}

export async function buildOpenRouterChatBody(req: ChatRequest): Promise<Json> {
  const { model } = req
  let messages = await toCompatMessages(req.messages, model)
  if (req.promptCache && needsCacheBreakpoints(model.id)) messages = addCacheBreakpoints(messages)
  const body: Json = { model: model.id, messages, stream: true }
  if (model.outputModalities.includes('image')) {
    body.modalities = model.outputModalities.includes('text') ? ['image', 'text'] : ['image']
  }
  // Unset effort / output cap = the model's own defaults (e.g. Claude then answers without extended thinking).
  const effort = reasoningEffortFor(req)
  if (effort) body.reasoning = { effort }
  if (req.temperature !== undefined && !model.supportsReasoning) body.temperature = req.temperature
  if (req.maxOutputTokens) body.max_tokens = req.maxOutputTokens
  if (req.webSearch && model.supportsWebSearch) body.plugins = [{ id: 'web' }]
  const sort = ROUTING_SORT[req.routing ?? 'fastest']
  if (sort) body.provider = { sort }
  if (req.cacheKey) {
    // Sticky routing: later turns go to the provider that already holds this chat's prompt cache.
    body.session_id = req.cacheKey.slice(0, 256)
    if (model.id.startsWith('openai/')) body.prompt_cache_key = promptCacheKey(req.cacheKey)
  }
  return body
}

export async function streamOpenRouter(req: ChatRequest, cb: StreamCallbacks): Promise<ChatResult> {
  return streamChatCompletions(
    {
      provider: 'openrouter',
      url: `${OPENROUTER_BASE}/chat/completions`,
      headers: openRouterHeaders(req.apiKey),
      body: await buildOpenRouterChatBody(req),
      model: req.model,
      signal: req.signal,
      idleTimeoutMs: req.idleTimeoutMs,
    },
    cb,
  )
}

interface ImagesResponse {
  data?: { b64_json?: string; media_type?: string; url?: string }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number }
}

export async function generateOpenRouterImage(req: ChatRequest, prompt: string, cb: StreamCallbacks): Promise<ChatResult> {
  const res = await requestJson<ImagesResponse>('openrouter', `${OPENROUTER_BASE}/images`, {
    method: 'POST',
    headers: openRouterHeaders(req.apiKey),
    body: JSON.stringify({ model: req.model.id, prompt }),
    signal: req.signal,
  })
  let count = 0
  for (const item of res.data ?? []) {
    if (!item.b64_json) continue
    const mimeType = item.media_type || 'image/png'
    cb.onImage?.({ mimeType, blob: base64ToBlob(item.b64_json, mimeType) })
    count++
  }
  if (!count) throw new ProviderError('openrouter', 'unknown', 'OpenRouter returned no image')
  const usage: Usage = {}
  const input = num(res.usage?.prompt_tokens)
  const output = num(res.usage?.completion_tokens)
  if (input !== undefined) usage.inputTokens = input
  if (output !== undefined) usage.outputTokens = output
  return { usage: withCost(req.model, usage, num(res.usage?.cost), count), finishReason: 'stop' }
}

export async function validateOpenRouterKey(apiKey: string): Promise<KeyValidation> {
  await requestJson('openrouter', `${OPENROUTER_BASE}/key`, { headers: openRouterHeaders(apiKey) })
  const creditsUsd = await openRouterCredits(apiKey)
  return creditsUsd === undefined ? { ok: true } : { ok: true, creditsUsd }
}

/**
 * `/credits` needs a management key, so ordinary keys fall back to the key's own remaining
 * spend limit from `/key` (only present when the key has a limit). Never throws.
 */
export async function openRouterCredits(apiKey: string): Promise<number | undefined> {
  const headers = openRouterHeaders(apiKey)
  try {
    const res = await requestJson<{ data?: Json }>('openrouter', `${OPENROUTER_BASE}/credits`, { headers })
    const total = num(res.data?.total_credits)
    const used = num(res.data?.total_usage)
    if (total !== undefined && used !== undefined) return roundNum(Math.max(0, total - used))
  } catch {
    // fall through to /key
  }
  try {
    const res = await requestJson<{ data?: Json }>('openrouter', `${OPENROUTER_BASE}/key`, { headers })
    const remaining = num(res.data?.limit_remaining)
    if (remaining !== undefined) return roundNum(Math.max(0, remaining))
  } catch {
    // unknown
  }
  return undefined
}
