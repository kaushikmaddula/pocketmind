/**
 * ModelClient over OpenRouter chat completions (streaming, tools, reasoning, citations, images, real cost) plus
 * Workers AI embeddings and a cached model catalog. Streaming parsing follows the v1 web app's proven logic.
 */
import { GENERATION_MODEL } from './generation'
import type { Citation, ModelInfo, Usage } from '../../../shared/protocol'
import {
  BrainError,
  type ChatMessage,
  type JsonSchema,
  type Kv,
  type ModelChunk,
  type ModelClient,
  type ModelRequest,
  type ModelResult,
  type ToolCall,
} from '../contracts'
import { cancelled, networkFailure, parseErrorBody, ProviderFailure, providerFailure, readFailure, stalledFailure } from './errors'
import { newId } from './ids'
import { readSSE } from './sse'
import { isAbortError, isObj, num, parseJson, sleep, str, type Json } from './util'

export const OPENROUTER_BASE = 'https://openrouter.ai/api/v1'
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000
const MAX_RETRIES = 3
const EMBED_MODEL = '@cf/baai/bge-m3'
const EMBED_BATCH = 64

export interface OpenRouterOptions {
  apiKey: string
  ai?: Ai
  /** catalog cache */
  kv?: Kv
  /** no bytes for this long → abort as stalled (OpenRouter sends keep-alive comments while a model thinks) */
  idleTimeoutMs?: number
  /** base backoff; tests set it to 1 */
  backoffMs?: number
  referer?: string
}

// ───────────── catalog ─────────────

interface RawModel {
  id: string
  name?: string
  created?: number
  context_length?: number | null
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  pricing?: Record<string, string | number | null | undefined>
  supported_parameters?: string[]
  top_provider?: { context_length?: number | null } | null
}

function perMTok(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1e6) / 1e6 : 0
}

// Dedicated web-grounded models and the online suffix can silently run searches outside the Exa tools.
function selfSearching(id: string): boolean {
  return /:online(?:$|:)|^(?:~?perplexity\/sonar|openai\/[^:]*-search(?:-|$|:))/i.test(id.trim())
}

export function toModelInfo(raw: RawModel): ModelInfo | undefined {
  // `~vendor/...-latest` aliases duplicate real entries; `:batch` entries only work through the Batch API.
  if (!raw.id || selfSearching(raw.id) || raw.id.startsWith('~') || raw.id.endsWith(':batch')) return undefined
  const params = raw.supported_parameters ?? []
  const output = raw.architecture?.output_modalities ?? ['text']
  const p = raw.pricing ?? {}
  const info: ModelInfo = {
    id: raw.id,
    name: raw.name || raw.id,
    provider: raw.id.split('/')[0] ?? 'openrouter',
    contextLength: raw.context_length ?? raw.top_provider?.context_length ?? 0,
    inputModalities: raw.architecture?.input_modalities ?? ['text'],
    outputModalities: output,
    pricing: { input: perMTok(p.prompt), output: perMTok(p.completion) },
    supportsTools: params.includes('tools'),
    supportsReasoning: params.includes('reasoning') || params.includes('include_reasoning'),
  }
  if (raw.created) info.createdAt = raw.created * 1000
  return info
}

// ───────────── streaming helpers ─────────────

/** Aborts when no bytes arrive for idleMs; also forwards the caller's signal. */
class IdleWatch {
  readonly ctrl = new AbortController()
  stalled = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly parent: AbortSignal | undefined,
    private readonly idleMs: number,
  ) {
    if (parent?.aborted) this.ctrl.abort(parent.reason)
    parent?.addEventListener('abort', this.onAbort, { once: true })
    this.touch()
  }

  touch(): void {
    clearTimeout(this.timer ?? null)
    if (this.ctrl.signal.aborted) return
    this.timer = setTimeout(() => {
      this.stalled = true
      this.ctrl.abort(new DOMException('stalled', 'AbortError'))
    }, this.idleMs)
  }

  stop(): void {
    clearTimeout(this.timer ?? null)
    this.parent?.removeEventListener('abort', this.onAbort)
  }

  private readonly onAbort = () => {
    clearTimeout(this.timer ?? null)
    this.ctrl.abort(this.parent?.reason)
  }
}

export function parseUsage(raw: unknown): { usage: Usage; hasCost: boolean } | undefined {
  if (!isObj(raw)) return undefined
  const details = isObj(raw.completion_tokens_details) ? raw.completion_tokens_details : {}
  const prompt = isObj(raw.prompt_tokens_details) ? raw.prompt_tokens_details : {}
  // BYOK calls (the owner's own provider key on OpenRouter) report cost = OpenRouter's fee only; the provider's
  // charge is in cost_details.upstream_inference_cost. The owner pays both.
  const costDetails = isObj(raw.cost_details) ? raw.cost_details : {}
  const upstream = raw.is_byok === true ? (num(costDetails.upstream_inference_cost) ?? 0) : 0
  const usage: Usage = {
    inputTokens: num(raw.prompt_tokens) ?? 0,
    outputTokens: num(raw.completion_tokens) ?? 0,
    costUsd: (num(raw.cost) ?? 0) + upstream,
  }
  const reasoning = num(details.reasoning_tokens)
  if (reasoning) usage.reasoningTokens = reasoning
  const cached = num(prompt.cached_tokens)
  if (cached) usage.cachedTokens = cached
  return { usage, hasCost: num(raw.cost) !== undefined }
}

/** Merges streamed reasoning_details fragments (same index+type) back into whole blocks. */
export function mergeReasoningDetails(into: Json[], incoming: unknown): void {
  if (!Array.isArray(incoming)) return
  for (const d of incoming) {
    if (!isObj(d)) continue
    const idx = num(d.index)
    const prev = into.find((x) => x.type === d.type && (idx === undefined ? x === into[into.length - 1] : num(x.index) === idx))
    if (!prev) {
      into.push({ ...d })
      continue
    }
    for (const field of ['text', 'summary', 'data'] as const) {
      if (typeof d[field] === 'string') prev[field] = `${typeof prev[field] === 'string' ? prev[field] : ''}${d[field]}`
    }
    for (const field of ['signature', 'id', 'format'] as const) if (d[field] != null && d[field] !== '') prev[field] = d[field]
  }
}

function reasoningText(delta: Json): string | undefined {
  const direct = str(delta.reasoning) ?? str(delta.reasoning_content)
  if (direct) return direct
  if (!Array.isArray(delta.reasoning_details)) return undefined
  let out = ''
  for (const d of delta.reasoning_details) {
    if (!isObj(d)) continue
    if (d.type === 'reasoning.text' && typeof d.text === 'string') out += d.text
    else if (d.type === 'reasoning.summary' && typeof d.summary === 'string') out += d.summary
  }
  return out || undefined
}

class Citations {
  readonly list: Citation[] = []
  private readonly seen = new Set<string>()

  add(url: unknown, title?: unknown, snippet?: unknown): boolean {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false
    let key: string
    let href: string
    try {
      const u = new URL(url)
      for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k)
      href = u.href
      key = `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`
    } catch {
      return false
    }
    if (this.seen.has(key)) return false
    this.seen.add(key)
    const c: Citation = { url: href }
    if (typeof title === 'string' && title.trim() && !/^\[?\d+\]?$/.test(title.trim())) c.title = title.trim()
    if (typeof snippet === 'string' && snippet.trim()) c.snippet = snippet.trim().slice(0, 300)
    this.list.push(c)
    return true
  }

  addAnnotations(list: unknown): boolean {
    if (!Array.isArray(list)) return false
    let changed = false
    for (const a of list) {
      if (!isObj(a) || a.type !== 'url_citation') continue
      const body = isObj(a.url_citation) ? a.url_citation : a
      changed = this.add(body.url, body.title, body.content) || changed
    }
    return changed
  }
}

interface PendingCall {
  id?: string
  name: string
  args: string
}

/** Strips fields OpenRouter doesn't take on input (assistant `reasoning` text) and empty assistant turns. */
export function toWireMessages(messages: ChatMessage[]): Json[] {
  const out: Json[] = []
  for (const m of messages) {
    if (m.role === 'assistant') {
      const hasCalls = !!m.tool_calls?.length
      if (!hasCalls && !(m.content ?? '').trim()) continue
      const wire: Json = { role: 'assistant', content: m.content ?? (hasCalls ? null : '') }
      if (hasCalls) wire.tool_calls = m.tool_calls
      if (m.reasoning_details?.length) wire.reasoning_details = m.reasoning_details
      out.push(wire)
    } else out.push({ ...m })
  }
  return out
}

// A schema retry is safe only when the provider can still serve the requested model.
class ModelPolicyError extends BrainError {}

// ───────────── client ─────────────

export class OpenRouterClient implements ModelClient {
  private memCatalog: { at: number; models: ModelInfo[] } | undefined
  private catalogPromise: Promise<ModelInfo[]> | undefined

  constructor(private readonly opts: OpenRouterOptions) {}

  private headers(): Record<string, string> {
    if (!this.opts.apiKey) throw new BrainError('provider_error', 'OPENROUTER_API_KEY is not set on the Brain', false, 500)
    return {
      Authorization: `Bearer ${this.opts.apiKey}`,
      'Content-Type': 'application/json',
      'X-Title': 'PocketMind',
      'HTTP-Referer': this.opts.referer ?? 'https://pocketmind-omega.vercel.app',
    }
  }

  async buildBody(req: ModelRequest): Promise<Json> {
    if (selfSearching(req.model) || req.plugins?.some((plugin) => plugin.id === 'web')) {
      throw new BrainError('bad_request', 'Built-in model search is disabled. Web research runs through Exa only.', false, 400)
    }
    // Public requests are normalized before planning. Reject a missed internal override here,
    // and disallow plugins or raw file parts that could implicitly invoke another model.
    if (req.model !== GENERATION_MODEL) throw new ModelPolicyError('model_unavailable', 'Only DeepSeek V4.1 Flash is enabled.', false, 400)
    if (req.plugins?.length || req.messages.some((m) => Array.isArray(m.content) && m.content.some((part) => part.type === 'file'))) {
      throw new BrainError('bad_request', 'This request requires an unsupported provider extension.', false, 400)
    }
    const info = await this.getModel(GENERATION_MODEL).catch(() => undefined)
    const body: Json = {
      model: GENERATION_MODEL,
      messages: toWireMessages(req.messages),
      stream: true,
      usage: { include: true },
    }
    if (req.tools?.length) {
      body.tools = req.tools
      if (req.toolChoice) body.tool_choice = req.toolChoice
    }
    if (req.reasoning?.enabled === false) {
      // “exclude” only hides reasoning. Disable it for synthesis to leave room for visible output.
      body.reasoning = { enabled: false }
    } else if (req.reasoning) {
      const r: Json = {}
      if (req.reasoning.effort) r.effort = req.reasoning.effort
      if (req.reasoning.maxTokens) r.max_tokens = req.reasoning.maxTokens
      if (req.reasoning.exclude) r.exclude = true
      body.reasoning = r
    }
    if (req.maxTokens) body.max_tokens = req.maxTokens
    // Reasoning models reject or ignore temperature.
    if (req.temperature !== undefined && !info?.supportsReasoning) body.temperature = req.temperature
    if (req.responseSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: req.responseSchema.name, strict: true, schema: req.responseSchema.schema },
      }
      body.provider = { require_parameters: true }
    }
    return body
  }

  async *stream(req: ModelRequest): AsyncIterable<ModelChunk> {
    const body = await this.buildBody(req)
    for (let attempt = 0; ; attempt++) {
      let emitted = false
      try {
        for await (const chunk of this.streamOnce(body, req)) {
          emitted = true
          yield chunk
        }
        return
      } catch (err) {
        const e = this.toFailure(err, req.signal)
        if (emitted || !e.retryable || attempt >= MAX_RETRIES || req.signal?.aborted) throw e
        const retryAfter = e instanceof ProviderFailure ? e.retryAfterMs : undefined
        const base = this.opts.backoffMs ?? 800
        const wait = Math.min(20_000, retryAfter ?? base * 2 ** attempt + Math.random() * base)
        await sleep(wait, req.signal).catch(() => {
          throw cancelled()
        })
      }
    }
  }

  private toFailure(err: unknown, signal?: AbortSignal): BrainError {
    if (err instanceof BrainError) return err
    if (signal?.aborted) return cancelled()
    if (isAbortError(err)) return cancelled()
    return networkFailure()
  }

  private async *streamOnce(body: Json, req: ModelRequest): AsyncGenerator<ModelChunk> {
    const watch = new IdleWatch(req.signal, this.opts.idleTimeoutMs ?? 120_000)
    try {
      let res: Response
      try {
        res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify(body),
          signal: watch.ctrl.signal,
        })
      } catch (err) {
        if (watch.stalled) throw stalledFailure()
        throw this.toFailure(err, req.signal)
      }
      watch.touch()
      if (!res.ok) throw await readFailure(res)
      if (!res.body) throw networkFailure()

      const calls = new Map<number, PendingCall>()
      const citations = new Citations()
      const seenImages = new Set<string>()
      const details: Json[] = []
      let usage: { usage: Usage; hasCost: boolean } | undefined
      let finish: string | undefined
      const model = GENERATION_MODEL
      let emittedContent = false

      const events = readSSE(res.body, () => watch.touch())
      for (;;) {
        let next: IteratorResult<{ data: string }>
        try {
          next = await events.next()
        } catch (err) {
          if (watch.stalled) throw stalledFailure()
          throw this.toFailure(err, req.signal)
        }
        if (next.done) break
        const data = next.value.data
        if (data === '[DONE]') break
        const chunk = parseJson(data)
        if (!isObj(chunk)) continue
        if (chunk.error !== undefined && chunk.error !== null) throw providerFailure(undefined, parseErrorBody(chunk))
        if (chunk.model != null && chunk.model !== GENERATION_MODEL) {
          throw new ModelPolicyError('model_unavailable', 'The provider returned a different model. This response was stopped.', false, 502)
        }
        const choice = Array.isArray(chunk.choices) && isObj(chunk.choices[0]) ? chunk.choices[0] : undefined
        const delta = choice ? (isObj(choice.delta) ? choice.delta : isObj(choice.message) ? choice.message : undefined) : undefined
        if (delta) {
          const r = reasoningText(delta)
          if (r) {
            emittedContent = true
            yield { type: 'reasoning', delta: r }
          }
          mergeReasoningDetails(details, delta.reasoning_details)
          const text = typeof delta.content === 'string' ? delta.content : undefined
          if (text) {
            emittedContent = true
            yield { type: 'text', delta: text }
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              if (!isObj(tc)) continue
              const index = num(tc.index) ?? calls.size
              const fn = isObj(tc.function) ? tc.function : {}
              const cur = calls.get(index) ?? { name: '', args: '' }
              if (typeof tc.id === 'string' && tc.id) cur.id = tc.id
              if (typeof fn.name === 'string') cur.name += fn.name
              if (typeof fn.arguments === 'string') cur.args += fn.arguments
              calls.set(index, cur)
            }
          }
          if (Array.isArray(delta.images)) {
            const urls: string[] = []
            for (const img of delta.images) {
              const url = isObj(img) ? (isObj(img.image_url) ? str(img.image_url.url) : str(img.url)) : undefined
              if (url && !seenImages.has(url)) {
                seenImages.add(url)
                urls.push(url)
              }
            }
            if (urls.length) {
              emittedContent = true
              yield { type: 'images', dataUrls: urls }
            }
          }
          if (citations.addAnnotations(delta.annotations)) yield { type: 'citations', citations: [...citations.list] }
        }
        if (Array.isArray(chunk.citations)) {
          let changed = false
          for (const c of chunk.citations) changed = (typeof c === 'string' ? citations.add(c) : isObj(c) && citations.add(c.url, c.title)) || changed
          if (changed) yield { type: 'citations', citations: [...citations.list] }
        }
        const fr = choice ? str(choice.finish_reason) : undefined
        if (fr) finish = fr
        const u = parseUsage(chunk.usage)
        if (u) usage = u
      }
      if (req.signal?.aborted) throw cancelled()
      if (finish === 'error' && !emittedContent && !calls.size) {
        throw new ProviderFailure('provider_error', 'The model stopped with an error before replying', true, 502)
      }
      for (const [, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
        if (!c.name) continue
        const call: ToolCall = { id: c.id || `call_${newId()}`, type: 'function', function: { name: c.name, arguments: c.args.trim() || '{}' } }
        yield { type: 'tool_call', call }
      }
      if (usage) {
        if (!usage.hasCost) usage.usage.costUsd = await this.estimateCost(model, usage.usage)
        yield { type: 'usage', usage: usage.usage, model }
      }
      const reason = (finish === 'tool_calls' || calls.size ? 'tool_calls' : finish ?? 'stop') as Extract<ModelChunk, { type: 'finish' }>['reason']
      yield details.length ? { type: 'finish', reason, reasoningDetails: details } : { type: 'finish', reason }
    } finally {
      watch.stop()
    }
  }

  private async estimateCost(model: string, usage: Usage): Promise<number> {
    const info = await this.getModel(model).catch(() => undefined)
    if (!info) return 0
    return (usage.inputTokens * info.pricing.input + usage.outputTokens * info.pricing.output) / 1e6
  }

  async complete(req: ModelRequest): Promise<ModelResult> {
    const result: ModelResult = {
      text: '',
      toolCalls: [],
      citations: [],
      images: [],
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      model: GENERATION_MODEL,
      finishReason: 'stop',
    }
    let reasoning = ''
    for await (const c of this.stream(req)) {
      switch (c.type) {
        case 'text':
          result.text += c.delta
          break
        case 'reasoning':
          reasoning += c.delta
          break
        case 'tool_call':
          result.toolCalls.push(c.call)
          break
        case 'citations':
          result.citations = c.citations
          break
        case 'images':
          result.images.push(...c.dataUrls)
          break
        case 'usage':
          result.usage = c.usage
          result.model = c.model
          break
        case 'finish':
          result.finishReason = c.reason
          if (c.reasoningDetails) result.reasoningDetails = c.reasoningDetails
          break
      }
    }
    if (reasoning) result.reasoning = reasoning
    return result
  }

  json<T>(req: ModelRequest & { responseSchema: { name: string; schema: JsonSchema } }): Promise<T> {
    return jsonWithRepair<T>((r) => this.complete(r), req)
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (!texts.length) return []
    if (!this.opts.ai) throw new BrainError('internal', 'Workers AI binding missing', false, 500)
    const out: Float32Array[] = []
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH).map((t) => t.slice(0, 8000) || ' ')
      const res = (await (this.opts.ai as unknown as { run(model: string, input: unknown): Promise<unknown> }).run(EMBED_MODEL, {
        text: batch,
      })) as { data?: number[][] }
      if (!Array.isArray(res?.data) || res.data.length !== batch.length) throw new BrainError('provider_error', 'Embedding failed', true, 502)
      for (const v of res.data) out.push(Float32Array.from(v))
    }
    return out
  }

  async catalog(): Promise<ModelInfo[]> {
    const now = Date.now()
    if (this.memCatalog && now - this.memCatalog.at < CATALOG_TTL_MS) return this.memCatalog.models
    const cached = this.opts.kv?.get<{ at: number; models: ModelInfo[] }>('catalog')
    const pinned = cached?.models.find((m) => m.id === GENERATION_MODEL)
    if (cached && pinned && now - cached.at < CATALOG_TTL_MS) {
      this.memCatalog = { at: cached.at, models: [pinned] }
      return this.memCatalog.models
    }
    this.catalogPromise ??= this.fetchCatalog()
      .then((models) => {
        this.memCatalog = { at: Date.now(), models }
        this.opts.kv?.put('catalog', this.memCatalog)
        return models
      })
      .catch((err) => {
        if (pinned) return [pinned]
        throw err
      })
      .finally(() => {
        this.catalogPromise = undefined
      })
    return this.catalogPromise
  }

  private async fetchCatalog(): Promise<ModelInfo[]> {
    let res: Response
    try {
      res = await fetch(`${OPENROUTER_BASE}/models`, { headers: { 'X-Title': 'PocketMind' } })
    } catch {
      throw networkFailure()
    }
    if (!res.ok) throw await readFailure(res)
    const body = (await res.json()) as { data?: unknown[] }
    const raw = body.data?.find((m) => isObj(m) && m.id === GENERATION_MODEL)
    const info = raw ? toModelInfo(raw as RawModel) : undefined
    return info ? [info] : []
  }

  async getModel(id: string): Promise<ModelInfo | undefined> {
    if (id !== GENERATION_MODEL) return undefined
    return (await this.catalog()).find((m) => m.id === id)
  }
}

type JsonRequest = ModelRequest & { responseSchema: { name: string; schema: JsonSchema } }

/**
 * Structured output: json_schema response_format, loose validation, one repair retry on bad JSON.
 * Falls back to instruction-only JSON when no provider of the model supports response_format.
 */
export async function jsonWithRepair<T>(complete: (req: ModelRequest) => Promise<ModelResult>, req: JsonRequest): Promise<T> {
  let first: ModelResult
  try {
    first = await complete(req)
  } catch (err) {
    if (err instanceof ModelPolicyError || !(err instanceof BrainError) || !['model_unavailable', 'provider_error'].includes(err.code) || err.status === 402 || err.retryable) throw err
    first = await complete(plainJsonRequest(req))
  }
  const parsed = parseLooseJson(first.text, req.responseSchema.schema)
  if (parsed.ok) return parsed.value as T
  const plain = plainJsonRequest(req)
  const retry = await complete({
    ...plain,
    messages: [
      ...plain.messages,
      { role: 'assistant', content: first.text.slice(0, 4000) },
      { role: 'user', content: `That was not valid JSON for the schema (${parsed.error}). Reply with only the corrected JSON object.` },
    ],
  })
  const again = parseLooseJson(retry.text, req.responseSchema.schema)
  if (again.ok) return again.value as T
  throw new BrainError('provider_error', `The model did not return valid JSON (${again.error})`, true, 502)
}

function plainJsonRequest(req: JsonRequest): ModelRequest {
  const { responseSchema, ...rest } = withJsonInstruction(req)
  void responseSchema
  return rest
}

function withJsonInstruction(req: JsonRequest): JsonRequest {
  const note = `Reply with only a JSON object (no prose, no code fences) matching this JSON schema:\n${JSON.stringify(req.responseSchema.schema)}`
  return { ...req, messages: [...req.messages, { role: 'system', content: note }] }
}

/** Parses JSON from a model reply (tolerates code fences / leading prose) and checks required top-level keys. */
export function parseLooseJson(text: string, schema: JsonSchema): { ok: true; value: unknown } | { ok: false; error: string } {
  let t = text.trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)
  if (fence?.[1]) t = fence[1].trim()
  let value = parseJson(t)
  if (value === undefined) {
    const start = t.search(/[[{]/)
    const end = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'))
    if (start >= 0 && end > start) value = parseJson(t.slice(start, end + 1))
  }
  if (value === undefined) return { ok: false, error: 'not JSON' }
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : []
  if (schema.type === 'object') {
    if (!isObj(value)) return { ok: false, error: 'expected an object' }
    const missing = required.filter((k) => !(k in value))
    if (missing.length) return { ok: false, error: `missing ${missing.join(', ')}` }
  }
  if (schema.type === 'array' && !Array.isArray(value)) return { ok: false, error: 'expected an array' }
  return { ok: true, value }
}
