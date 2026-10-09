import { withCost } from '@/lib/cost'
import type { ModelInfo, Modality, ReasoningEffort, Usage } from '@/lib/types'
import { userContentParts } from './content'
import { completeDraft, prettifyModelId, type DraftModel } from './drafts'
import { base64ToBlob } from './encoding'
import { ProviderError, type ErrorInfo } from './errors'
import { fnv1a } from './hash'
import { authHeaders, jsonHeaders, requestJson } from './http'
import { promptCacheKey } from './promptCache'
import { streamResponsesApi, toResponsesPart, type ResponsesContent } from './responses'
import type { ChatRequest, ChatResult, KeyValidation, StreamCallbacks } from './types'
import { isObj, num, reasoningEffortFor, type Json } from './util'

export const OPENAI_BASE = 'https://api.openai.com/v1'

/** Responses `web_search` tool: $10 per 1k search calls; search content tokens are billed as input. */
export const OPENAI_WEB_SEARCH_CALL_USD = 0.01

const NOT_CHAT = /embedding|tts|whisper|transcribe|audio|realtime|moderation|search|instruct|davinci|babbage|image|dall-e|computer-use|deep-research/

/** 'chat' for text models usable via the Responses API, 'image' for the Images API, undefined to hide. */
export function classifyOpenAIModel(id: string): 'chat' | 'image' | undefined {
  const lower = id.toLowerCase()
  if (/^(gpt-image|dall-e|chatgpt-image)/.test(lower)) return 'image'
  if (!/^(gpt-|chatgpt-|o\d)/.test(lower)) return undefined
  if (NOT_CHAT.test(lower)) return undefined
  return 'chat'
}

const SNAPSHOT = /-(\d{4}-\d{2}-\d{2}|\d{4})$/

export function stripSnapshot(id: string): string {
  return id.replace(SNAPSHOT, '')
}

/** Drops dated snapshots (`-2024-08-06`, `-0613`) when the undated alias is also listed. */
export function hideSnapshots(ids: string[]): string[] {
  const all = new Set(ids)
  return ids.filter((id) => {
    const base = stripSnapshot(id)
    return base === id || !all.has(base)
  })
}

function gptMajor(id: string): number {
  const m = /^(?:chat)?gpt-(\d+)/.exec(id)
  return m ? Number(m[1]) : 0
}

export function openAIInputHeuristic(id: string): Modality[] {
  const l = id.toLowerCase()
  if (/^(o1-mini|o3-mini)/.test(l)) return ['text']
  if (/^(gpt-4o|gpt-4\.1|gpt-4\.5|chatgpt-4o|o1|o3|o4)/.test(l) || gptMajor(l) >= 5) return ['text', 'image', 'file']
  if (/^gpt-4-turbo/.test(l)) return ['text', 'image']
  return ['text']
}

export function openAIReasoningHeuristic(id: string): boolean {
  const l = id.toLowerCase()
  if (/^o\d/.test(l)) return true
  return gptMajor(l) >= 5 && !/-chat/.test(l)
}

/**
 * Models whose docs list the Responses `web_search` tool: GPT-4o / 4o-mini, GPT-4.1 / 4.1-mini,
 * o3, o3-pro, o4-mini, gpt-oss and every GPT-5+ model. Not 4.1-nano, o1, o3-mini, chatgpt-4o, GPT-4/3.5.
 */
export function openAIWebSearchHeuristic(id: string): boolean {
  const l = stripSnapshot(id.toLowerCase())
  if (/^(gpt-4o|gpt-4o-mini|gpt-4\.1|gpt-4\.1-mini|o3|o3-pro|o4-mini)$/.test(l)) return true
  return /^gpt-oss/.test(l) || (/^gpt-/.test(l) && gptMajor(l) >= 5)
}

/** Documented effort subsets: GPT-5 Pro only takes `high`; later Pro models take `medium` and `high`. */
export function openAIReasoningEfforts(id: string): Exclude<ReasoningEffort, 'default'>[] | undefined {
  const l = stripSnapshot(id.toLowerCase())
  if (l === 'gpt-5-pro') return ['high']
  if (/^gpt-\d+(\.\d+)?-pro$/.test(l) && gptMajor(l) >= 5) return ['medium', 'high']
  return undefined
}

export async function listOpenAIDrafts(apiKey: string): Promise<DraftModel[]> {
  const res = await requestJson<{ data?: unknown }>('openai', `${OPENAI_BASE}/models`, { headers: authHeaders(apiKey) })
  const created = new Map<string, number | undefined>()
  const kinds = new Map<string, 'chat' | 'image'>()
  for (const m of Array.isArray(res.data) ? res.data : []) {
    if (!isObj(m) || typeof m.id !== 'string') continue
    const kind = classifyOpenAIModel(m.id)
    if (!kind) continue
    kinds.set(m.id, kind)
    created.set(m.id, num(m.created))
  }
  return hideSnapshots([...kinds.keys()]).map((id) => {
    const draft: DraftModel = { key: `openai:${id}`, provider: 'openai', id, kind: kinds.get(id)! }
    const c = created.get(id)
    if (c) draft.createdAt = c
    return draft
  })
}

export function finalizeOpenAIDraft(d: DraftModel): ModelInfo {
  const image = d.kind === 'image'
  return completeDraft(
    {
      ...d,
      // Responses streaming here is text-only; image generation goes through the Images API.
      outputModalities: image ? ['image'] : ['text'],
      inputModalities: image ? ['text'] : d.inputModalities,
    },
    {
      name: prettifyModelId(d.id),
      inputModalities: openAIInputHeuristic(d.id),
      outputModalities: ['text'],
      supportsReasoning: !image && openAIReasoningHeuristic(d.id),
      supportsTools: !image && !/^chatgpt-/.test(d.id),
      supportsWebSearch: !image && openAIWebSearchHeuristic(d.id),
      reasoningEfforts: image ? undefined : openAIReasoningEfforts(d.id),
    },
  )
}

interface ResponsesInputItem {
  role: 'developer' | 'user' | 'assistant'
  content: ResponsesContent[]
}

/**
 * The first system message becomes `instructions` (the stable, cacheable prefix); later system messages
 * (memories, time, summary) stay in place as `developer` items so changing them doesn't rewrite that prefix.
 */
export async function buildOpenAIResponsesBody(req: ChatRequest, opts: { summary?: boolean } = {}): Promise<Json> {
  const { model } = req
  let instructions: string | undefined
  const input: ResponsesInputItem[] = []
  for (const m of req.messages) {
    if (m.role === 'system') {
      const text = m.content.trim()
      if (!text) continue
      if (instructions === undefined) instructions = text
      else input.push({ role: 'developer', content: [{ type: 'input_text', text }] })
      continue
    }
    if (m.role === 'assistant') {
      if (m.content.trim()) input.push({ role: 'assistant', content: [{ type: 'output_text', text: m.content }] })
      continue
    }
    const parts = (await userContentParts(m, model)).map(toResponsesPart)
    input.push({ role: 'user', content: parts.length ? parts : [{ type: 'input_text', text: '' }] })
  }
  const body: Json = { model: model.id, input, stream: true, store: false }
  if (instructions) body.instructions = instructions
  if (model.supportsReasoning) {
    const reasoning: Json = {}
    const effort = reasoningEffortFor(req)
    if (effort) reasoning.effort = effort
    if (opts.summary !== false) reasoning.summary = 'auto'
    if (Object.keys(reasoning).length) body.reasoning = reasoning
  } else if (req.temperature !== undefined) {
    body.temperature = req.temperature
  }
  if (req.maxOutputTokens) body.max_output_tokens = Math.max(16, req.maxOutputTokens)
  if (req.webSearch && model.supportsWebSearch) body.tools = [{ type: 'web_search' }]
  // Routes a chat's turns to the machine holding its prefix cache (GPT-5.6+ also needs it for reliable matching).
  if (req.cacheKey) body.prompt_cache_key = promptCacheKey(req.cacheKey)
  return body
}

/** Unverified orgs get a 400 when asking for reasoning summaries. */
export function isSummaryRejection(status: number | undefined, info: ErrorInfo): boolean {
  if (status !== undefined && status !== 400) return false
  if (info.param === 'reasoning.summary') return true
  const message = info.message ?? ''
  return /summar/i.test(message) && /verif|not supported|unsupported|not allowed|organization|permission/i.test(message)
}

class SummaryRejected extends Error {
  readonly orgWide: boolean
  constructor(info: ErrorInfo) {
    super('reasoning summary rejected')
    this.orgWide = /verif|organization/i.test(info.message ?? '')
  }
}

/** `key` (org not verified) or `key:model` fingerprints that rejected reasoning summaries this session. */
const noSummary = new Set<string>()

async function streamResponses(
  req: ChatRequest,
  cb: StreamCallbacks,
  summary: boolean,
  emitted: { any: boolean },
): Promise<ChatResult> {
  return streamResponsesApi(
    {
      provider: 'openai',
      url: `${OPENAI_BASE}/responses`,
      headers: jsonHeaders(req.apiKey),
      body: await buildOpenAIResponsesBody(req, { summary }),
      model: req.model,
      signal: req.signal,
      idleTimeoutMs: req.idleTimeoutMs,
      searchCallUsd: OPENAI_WEB_SEARCH_CALL_USD,
      mapError: (info, status, any) => (summary && !any && isSummaryRejection(status, info) ? new SummaryRejected(info) : undefined),
    },
    cb,
    emitted,
  )
}

export async function streamOpenAI(req: ChatRequest, cb: StreamCallbacks): Promise<ChatResult> {
  const keyId = fnv1a(req.apiKey)
  const modelId = `${keyId}:${req.model.id}`
  const summary = req.model.supportsReasoning && !noSummary.has(keyId) && !noSummary.has(modelId)
  const emitted = { any: false }
  try {
    return await streamResponses(req, cb, summary, emitted)
  } catch (err) {
    if (!(err instanceof SummaryRejected)) throw err
    noSummary.add(err.orgWide ? keyId : modelId)
    return streamResponses(req, cb, false, emitted)
  }
}

export function buildOpenAIImageBody(model: ModelInfo, prompt: string): Json {
  const body: Json = { model: model.id, prompt, n: 1 }
  // gpt-image-* always returns base64; DALL·E defaults to URLs.
  if (/^dall-e/i.test(model.id)) body.response_format = 'b64_json'
  return body
}

interface ImagesResponse {
  data?: { b64_json?: string }[]
  output_format?: string
  usage?: { input_tokens?: number; output_tokens?: number }
}

export async function generateOpenAIImage(req: ChatRequest, prompt: string, cb: StreamCallbacks): Promise<ChatResult> {
  const res = await requestJson<ImagesResponse>('openai', `${OPENAI_BASE}/images/generations`, {
    method: 'POST',
    headers: jsonHeaders(req.apiKey),
    body: JSON.stringify(buildOpenAIImageBody(req.model, prompt)),
    signal: req.signal,
  })
  const format = res.output_format === 'jpg' ? 'jpeg' : res.output_format
  const mimeType = format ? `image/${format}` : 'image/png'
  let count = 0
  for (const item of res.data ?? []) {
    if (!item.b64_json) continue
    cb.onImage?.({ mimeType, blob: base64ToBlob(item.b64_json, mimeType) })
    count++
  }
  if (!count) throw new ProviderError('openai', 'unknown', 'OpenAI returned no image')
  const usage: Usage = {}
  const input = num(res.usage?.input_tokens)
  const output = num(res.usage?.output_tokens)
  if (input !== undefined) usage.inputTokens = input
  if (output !== undefined) usage.outputTokens = output
  return { usage: withCost(req.model, usage, undefined, count), finishReason: 'stop' }
}

export async function validateOpenAIKey(apiKey: string): Promise<KeyValidation> {
  if (apiKey.startsWith('sk-or-')) {
    return { ok: false, code: 'invalid_key', error: 'This looks like an OpenRouter key. Add it under OpenRouter instead.' }
  }
  await requestJson('openai', `${OPENAI_BASE}/models`, { headers: authHeaders(apiKey) })
  return { ok: true }
}
