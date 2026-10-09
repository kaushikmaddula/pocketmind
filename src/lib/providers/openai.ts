import { withCost } from '@/lib/cost'
import type { ModelInfo, Modality, Usage } from '@/lib/types'
import { userContentParts, type ContentPart } from './content'
import { completeDraft, prettifyModelId, type DraftModel } from './drafts'
import { base64ToBlob } from './encoding'
import { ProviderError, parseErrorBody, providerError, type ErrorInfo } from './errors'
import { fnv1a } from './hash'
import { authHeaders, jsonHeaders, readError, requestJson, send, streamEvents } from './http'
import type { ChatRequest, ChatResult, KeyValidation, StreamCallbacks } from './types'
import { isObj, num, parseJson, reasoningEffortFor, str, type Json } from './util'

export const OPENAI_BASE = 'https://api.openai.com/v1'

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
    },
  )
}

type ResponsesContent =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string }
  | { type: 'input_file'; filename: string; file_data: string }
  | { type: 'output_text'; text: string }

interface ResponsesInputItem {
  role: 'user' | 'assistant'
  content: ResponsesContent[]
}

function toResponsesPart(part: ContentPart): ResponsesContent {
  if (part.type === 'text') return { type: 'input_text', text: part.text }
  if (part.type === 'image') return { type: 'input_image', image_url: part.dataUrl }
  return { type: 'input_file', filename: part.name, file_data: part.dataUrl }
}

export async function buildOpenAIResponsesBody(req: ChatRequest, opts: { summary?: boolean } = {}): Promise<Json> {
  const { model } = req
  const instructions = req.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content.trim())
    .filter(Boolean)
    .join('\n\n')
  const input: ResponsesInputItem[] = []
  for (const m of req.messages) {
    if (m.role === 'system') continue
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

export function parseResponsesUsage(raw: unknown): Usage | undefined {
  if (!isObj(raw)) return undefined
  const usage: Usage = {}
  const input = num(raw.input_tokens)
  const output = num(raw.output_tokens)
  const details = isObj(raw.output_tokens_details) ? raw.output_tokens_details : {}
  const reasoning = num(details.reasoning_tokens)
  if (input !== undefined) usage.inputTokens = input
  if (output !== undefined) usage.outputTokens = output
  if (reasoning) usage.reasoningTokens = reasoning
  return usage
}

function streamErrorInfo(data: Json): ErrorInfo {
  if (isObj(data.error)) return parseErrorBody(data)
  return { message: str(data.message), code: str(data.code), param: str(data.param) }
}

async function streamResponses(
  req: ChatRequest,
  cb: StreamCallbacks,
  summary: boolean,
  emitted: { any: boolean },
): Promise<ChatResult> {
  const body = await buildOpenAIResponsesBody(req, { summary })
  const res = await send('openai', `${OPENAI_BASE}/responses`, {
    method: 'POST',
    headers: jsonHeaders(req.apiKey),
    body: JSON.stringify(body),
    signal: req.signal,
  })
  if (!res.ok) {
    const { error, info } = await readError('openai', res)
    if (summary && isSummaryRejection(res.status, info)) throw new SummaryRejected(info)
    throw error
  }
  let usage: Usage | undefined
  let finishReason: string | undefined
  let lastReasoningPart: string | undefined
  for await (const event of streamEvents('openai', res, req.signal)) {
    if (event.data === '[DONE]') break
    const data = parseJson(event.data)
    if (!isObj(data)) continue
    const type = str(data.type) ?? event.event
    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
      const delta = str(data.delta)
      if (delta) {
        emitted.any = true
        cb.onText(delta)
      }
    } else if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
      const delta = str(data.delta)
      if (!delta) continue
      const part = `${String(data.item_id)}:${String(data.summary_index ?? data.content_index ?? 0)}`
      const sep = lastReasoningPart !== undefined && part !== lastReasoningPart ? '\n\n' : ''
      lastReasoningPart = part
      emitted.any = true
      cb.onReasoning?.(sep + delta)
    } else if (type === 'response.completed' || type === 'response.incomplete') {
      const response = isObj(data.response) ? data.response : {}
      usage = parseResponsesUsage(response.usage)
      if (type === 'response.completed') {
        finishReason = 'stop'
      } else {
        const reason = isObj(response.incomplete_details) ? str(response.incomplete_details.reason) : undefined
        finishReason = reason === 'max_output_tokens' ? 'length' : (reason ?? 'incomplete')
      }
      break
    } else if (type === 'response.failed') {
      const response = isObj(data.response) ? data.response : {}
      throw providerError('openai', parseErrorBody({ error: isObj(response.error) ? response.error : {} }))
    } else if (type === 'error') {
      const info = streamErrorInfo(data)
      if (summary && !emitted.any && isSummaryRejection(undefined, info)) throw new SummaryRejected(info)
      throw providerError('openai', info)
    }
  }
  if (req.signal?.aborted) throw new ProviderError('openai', 'aborted', 'Stopped')
  const result: ChatResult = {}
  if (finishReason) result.finishReason = finishReason
  if (usage) result.usage = withCost(req.model, usage)
  return result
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
