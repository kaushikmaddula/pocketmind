import { withCost, type CachePricing } from '@/lib/cost'
import type { ModelInfo, ReasoningEffort, Usage } from '@/lib/types'
import { onlyText, userContentParts } from './content'
import { completeDraft, prettifyModelId, type DraftModel } from './drafts'
import { base64ToBlob } from './encoding'
import { ProviderError } from './errors'
import { authHeaders, jsonHeaders, requestJson } from './http'
import { promptCacheKey } from './promptCache'
import { streamResponsesApi, toResponsesPart, type ResponsesContent } from './responses'
import type { ChatRequest, ChatResult, KeyValidation, StreamCallbacks } from './types'
import { isObj, num, reasoningEffortFor, roundNum, str, toModalities, type Json } from './util'

export const XAI_BASE = 'https://api.x.ai/v1'

/** xAI token prices are integers in USD cents per 100M tokens → USD per 1M tokens. */
export function xaiPerMTok(value: unknown): number | undefined {
  const n = num(value)
  return n === undefined || n < 0 ? undefined : roundNum(n / 10_000)
}

/**
 * USD per image at the default tier (medium quality, 1k). `pricing[].price_per_image` is in
 * 1e-8 cents. `image_price` is documented as cents, but the docs' own example (200000000) only
 * makes sense in the same 1e-8-cent unit, so large values are treated that way.
 */
export function xaiImagePrice(raw: Json): number | undefined {
  if (Array.isArray(raw.pricing)) {
    const tiers = raw.pricing.filter(isObj)
    const tier = tiers.find((t) => t.quality === 'medium' && t.resolution === '1k') ?? tiers[0]
    const v = tier ? num(tier.price_per_image) : undefined
    if (v !== undefined) return roundNum(v / 1e10)
  }
  const v = num(raw.image_price)
  if (v === undefined) return undefined
  return roundNum(v >= 100_000 ? v / 1e10 : v / 100)
}

function chatPricing(raw: Json): CachePricing | undefined {
  const pricing: CachePricing = {}
  const input = xaiPerMTok(raw.prompt_text_token_price)
  const output = xaiPerMTok(raw.completion_text_token_price)
  // 0 means "not listed" here, not free cache reads.
  const cached = xaiPerMTok(raw.cached_prompt_text_token_price)
  if (input !== undefined) pricing.inputPerMTok = input
  if (output !== undefined) pricing.outputPerMTok = output
  if (input !== undefined && cached) pricing.cacheReadPerMTok = cached
  return Object.keys(pricing).length ? pricing : undefined
}

function efforts(raw: Json | undefined): string[] | undefined {
  if (!raw || !isObj(raw.capabilities)) return undefined
  const list = raw.capabilities.reasoning_effort
  return Array.isArray(list) ? list.filter((e): e is string => typeof e === 'string') : []
}

function isImageId(id: string): boolean {
  return /imagine|image/.test(id) && !/vision/.test(id)
}

const EFFORTS: Exclude<ReasoningEffort, 'default'>[] = ['low', 'medium', 'high']

/** Only set when the model accepts a strict subset of low/medium/high. */
function effortSubset(accepted: string[]): Exclude<ReasoningEffort, 'default'>[] | undefined {
  const levels = EFFORTS.filter((e) => accepted.includes(e))
  return levels.length < EFFORTS.length ? levels : undefined
}

/** Server-side tools (web_search) need an agentic Grok 4 model; Grok 3 and the coding models don't take them. */
export function xaiWebSearchHeuristic(id: string): boolean {
  return /^grok-4/.test(id.toLowerCase()) && !isImageId(id)
}

/** Normalizes one `/language-models` entry (optionally merged with its `/models` entry). */
export function xaiChatDraft(raw: Json, basic?: Json): DraftModel | undefined {
  const id = str(raw.id)
  if (!id) return undefined
  const output = toModalities(raw.output_modalities)
  if (output.length && !output.includes('text')) return undefined
  if (/video|embed|tts|voice/.test(id) || isImageId(id)) return undefined
  const draft: DraftModel = { key: `xai:${id}`, provider: 'xai', id, kind: 'chat', outputModalities: ['text'] }
  // Inline xAI requests only take images; documents need an uploaded file_id (Files API).
  const input = toModalities(raw.input_modalities ?? basic?.input_modalities).filter((m) => m === 'text' || m === 'image')
  if (input.length) draft.inputModalities = input.includes('text') ? input : ['text', ...input]
  const pricing = chatPricing(raw) ?? (basic ? chatPricing(basic) : undefined)
  if (pricing) draft.pricing = pricing
  const context = num(raw.context_length) ?? num(basic?.context_length)
  if (context) draft.contextLength = context
  const created = num(raw.created) ?? num(basic?.created)
  if (created) draft.createdAt = created
  const accepted = efforts(raw) ?? efforts(basic)
  if (/non-reasoning/.test(id)) draft.supportsReasoning = false
  else if (accepted !== undefined) draft.supportsReasoning = accepted.length > 0
  const subset = accepted?.length ? effortSubset(accepted) : undefined
  if (subset && draft.supportsReasoning !== false) draft.reasoningEfforts = subset
  const aliases = [raw.aliases, basic?.aliases].flatMap((a) => (Array.isArray(a) ? a : [])).filter((a): a is string => typeof a === 'string')
  if (aliases.length) draft.aliases = [...new Set(aliases)]
  return draft
}

export function xaiImageDraft(raw: Json): DraftModel | undefined {
  const id = str(raw.id)
  if (!id || /video/.test(id)) return undefined
  const draft: DraftModel = {
    key: `xai:${id}`,
    provider: 'xai',
    id,
    kind: 'image',
    inputModalities: ['text'],
    outputModalities: ['image'],
    supportsReasoning: false,
    supportsTools: false,
  }
  const perImage = xaiImagePrice(raw)
  if (perImage !== undefined) draft.pricing = { perImage }
  const created = num(raw.created)
  if (created) draft.createdAt = created
  return draft
}

function listOf(res: PromiseSettledResult<Json>, field: 'models' | 'data'): Json[] | undefined {
  if (res.status !== 'fulfilled') return undefined
  const list = res.value[field]
  return Array.isArray(list) ? list.filter(isObj) : []
}

export async function listXaiDrafts(apiKey: string): Promise<DraftModel[]> {
  const get = (path: string) => requestJson<Json>('xai', `${XAI_BASE}${path}`, { headers: authHeaders(apiKey) })
  const [lang, images, basic] = await Promise.allSettled([get('/language-models'), get('/image-generation-models'), get('/models')])
  const failures = [lang, images, basic].flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []))
  const fatal = failures.find((e) => e instanceof ProviderError && (e.code === 'invalid_key' || e.code === 'insufficient_credits'))
  if (fatal) throw fatal

  const langList = listOf(lang, 'models')
  const imageList = listOf(images, 'models')
  const basicList = listOf(basic, 'data')
  if (!langList && !basicList) throw failures[0] ?? new ProviderError('xai', 'unknown', 'Could not list xAI models')

  const basicById = new Map((basicList ?? []).map((m) => [String(m.id), m]))
  const drafts = new Map<string, DraftModel>()
  const chatSource = langList ?? basicList ?? []
  for (const raw of chatSource) {
    const d = xaiChatDraft(raw, langList ? basicById.get(String(raw.id)) : undefined)
    if (d) drafts.set(d.key, d)
  }
  const imageSource = imageList ?? (basicList ?? []).filter((m) => m.image_price != null || isImageId(String(m.id)))
  for (const raw of imageSource) {
    const d = xaiImageDraft(raw)
    if (d && !drafts.has(d.key)) drafts.set(d.key, d)
  }
  return [...drafts.values()]
}

export function finalizeXaiDraft(d: DraftModel): ModelInfo {
  const image = d.kind === 'image'
  return completeDraft(d, {
    name: d.id === 'latest' ? 'Grok (latest)' : prettifyModelId(d.id),
    inputModalities: ['text'],
    outputModalities: image ? ['image'] : ['text'],
    supportsReasoning: !image && /reasoning|grok-3-mini/.test(d.id) && !/non-reasoning/.test(d.id),
    supportsTools: !image,
    supportsWebSearch: !image && xaiWebSearchHeuristic(d.id),
  })
}

type XaiInputItem =
  | { role: 'system' | 'assistant'; content: string }
  | { role: 'user'; content: string | ResponsesContent[] }

/**
 * `/v1/responses` body. xAI's chat completions is legacy: no server-side tools (web_search) and
 * some models (grok-4.20-multi-agent) aren't served there at all, so every xAI chat uses Responses.
 */
export async function buildXaiResponsesBody(req: ChatRequest): Promise<Json> {
  const { model } = req
  const input: XaiInputItem[] = []
  for (const m of req.messages) {
    if (m.role !== 'user') {
      if (m.content.trim()) input.push({ role: m.role, content: m.content })
      continue
    }
    const parts = await userContentParts(m, model)
    input.push({ role: 'user', content: onlyText(parts) ?? parts.map(toResponsesPart) })
  }
  const body: Json = { model: model.id, input, stream: true, store: false }
  if (req.webSearch && model.supportsWebSearch) body.tools = [{ type: 'web_search' }]
  const effort = reasoningEffortFor(req)
  if (effort) body.reasoning = { effort }
  if (req.temperature !== undefined && !model.supportsReasoning) body.temperature = req.temperature
  // The multi-agent variant rejects an output cap.
  if (req.maxOutputTokens && !/multi-agent/.test(model.id)) body.max_output_tokens = req.maxOutputTokens
  // Same as the x-grok-conv-id header: keeps a chat on the server that holds its prompt cache.
  if (req.cacheKey) body.prompt_cache_key = promptCacheKey(req.cacheKey)
  return body
}

export async function streamXai(req: ChatRequest, cb: StreamCallbacks): Promise<ChatResult> {
  const body = await buildXaiResponsesBody(req)
  const run = () =>
    streamResponsesApi(
      {
        provider: 'xai',
        url: `${XAI_BASE}/responses`,
        headers: jsonHeaders(req.apiKey),
        body,
        model: req.model,
        signal: req.signal,
        idleTimeoutMs: req.idleTimeoutMs,
      },
      cb,
    )
  try {
    return await run()
  } catch (err) {
    // Not every Grok reasoning model accepts an effort; retry once without it.
    const rejected = err instanceof ProviderError && err.code === 'bad_request' && (err.status === 400 || err.status === 422)
    if (!rejected || body.reasoning === undefined || !/reasoning/i.test(err.message)) throw err
    delete body.reasoning
    return run()
  }
}

export function buildXaiImageBody(model: ModelInfo, prompt: string): Json {
  return { model: model.id, prompt, n: 1, response_format: 'b64_json' }
}

interface ImagesResponse {
  data?: { b64_json?: string | null; mime_type?: string | null }[]
  usage?: { input_tokens?: number | null; output_tokens?: number | null; cost_in_usd_ticks?: number }
}

export async function generateXaiImage(req: ChatRequest, prompt: string, cb: StreamCallbacks): Promise<ChatResult> {
  const res = await requestJson<ImagesResponse>('xai', `${XAI_BASE}/images/generations`, {
    method: 'POST',
    headers: jsonHeaders(req.apiKey),
    body: JSON.stringify(buildXaiImageBody(req.model, prompt)),
    signal: req.signal,
  })
  let count = 0
  for (const item of res.data ?? []) {
    if (!item.b64_json) continue
    const mimeType = item.mime_type || 'image/jpeg'
    cb.onImage?.({ mimeType, blob: base64ToBlob(item.b64_json, mimeType) })
    count++
  }
  if (!count) throw new ProviderError('xai', 'unknown', 'xAI returned no image')
  const usage: Usage = {}
  const input = num(res.usage?.input_tokens)
  const output = num(res.usage?.output_tokens)
  if (input !== undefined) usage.inputTokens = input
  if (output !== undefined) usage.outputTokens = output
  const ticks = num(res.usage?.cost_in_usd_ticks)
  return { usage: withCost(req.model, usage, ticks !== undefined ? ticks / 1e10 : undefined, count), finishReason: 'stop' }
}

export async function validateXaiKey(apiKey: string): Promise<KeyValidation> {
  try {
    const info = await requestJson<Json>('xai', `${XAI_BASE}/api-key`, { headers: authHeaders(apiKey) })
    if (info.api_key_blocked === true || info.api_key_disabled === true || info.team_blocked === true) {
      return { ok: false, code: 'invalid_key', error: 'This xAI key is disabled or blocked. Check it in the xAI console.' }
    }
    return { ok: true }
  } catch (err) {
    if (!(err instanceof ProviderError) || !['model_unavailable', 'unknown', 'bad_request'].includes(err.code)) throw err
  }
  await requestJson('xai', `${XAI_BASE}/models`, { headers: authHeaders(apiKey) })
  return { ok: true }
}
