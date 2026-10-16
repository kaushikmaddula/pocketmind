/**
 * A small OpenRouter-backed ModelClient for live harness tests and the eval runner (outside the Worker).
 * Mirrors what core's client does for the calls the harness makes: complete, json (json_schema), embed (bge-m3).
 * Tracks spend so live runs can report what they cost.
 */
import type { ModelInfo } from '../../shared/protocol'
import type { ModelClient, ModelRequest, ModelResult } from '../../brain/src/contracts'
import { extractJsonObject } from '../../brain/src/harness/text'

const BASE = 'https://openrouter.ai/api/v1'

export interface LiveClient extends ModelClient {
  /** USD spent so far through this client */
  spent(): number
  /** per-call log: feature, model, ms, cost */
  log: { feature: string; model: string; ms: number; costUsd: number }[]
}

function body(req: ModelRequest): Record<string, unknown> {
  const b: Record<string, unknown> = { model: req.model, messages: req.messages, usage: { include: true } }
  if (req.tools?.length) b.tools = req.tools
  if (req.toolChoice) b.tool_choice = req.toolChoice
  if (req.reasoning) b.reasoning = req.reasoning
  if (req.maxTokens) b.max_tokens = req.maxTokens
  if (req.temperature !== undefined) b.temperature = req.temperature
  if (req.plugins) b.plugins = req.plugins
  if (req.fallbacks?.length) b.models = [req.model, ...req.fallbacks]
  if (req.responseSchema) b.response_format = { type: 'json_schema', json_schema: { name: req.responseSchema.name, strict: true, schema: req.responseSchema.schema } }
  return b
}

export function openRouterClient(key: string): LiveClient {
  let spent = 0
  const log: LiveClient['log'] = []
  let catalog: ModelInfo[] | undefined

  async function post(path: string, payload: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'PocketMind harness tests' },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok || data.error) {
      const err = data.error as { message?: string } | undefined
      throw new Error(`OpenRouter ${res.status}: ${err?.message ?? res.statusText}`)
    }
    return data
  }

  const client: LiveClient = {
    log,
    spent: () => spent,
    async *stream() {
      throw new Error('stream not implemented in the live test client')
    },
    async complete(req): Promise<ModelResult> {
      const t0 = Date.now()
      const data = await post('/chat/completions', body(req), req.signal)
      const choice = (data.choices as { message?: { content?: string; reasoning?: string }; finish_reason?: string }[] | undefined)?.[0]
      const usage = (data.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; cost?: number }
      const cost = Number(usage.cost ?? 0)
      spent += cost
      log.push({ feature: req.feature, model: String(data.model ?? req.model), ms: Date.now() - t0, costUsd: cost })
      return {
        text: choice?.message?.content ?? '',
        ...(choice?.message?.reasoning ? { reasoning: choice.message.reasoning } : {}),
        toolCalls: [],
        citations: [],
        images: [],
        usage: { inputTokens: usage.prompt_tokens ?? 0, outputTokens: usage.completion_tokens ?? 0, costUsd: cost },
        model: String(data.model ?? req.model),
        finishReason: choice?.finish_reason ?? 'stop',
      }
    },
    async json<T>(req: ModelRequest & { responseSchema: { name: string; schema: Record<string, unknown> } }): Promise<T> {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await client.complete(req)
        const obj = extractJsonObject(res.text)
        if (obj) return obj as T
      }
      throw new Error(`${req.feature}: no JSON after retry`)
    },
    async embed(texts) {
      const t0 = Date.now()
      const data = await post('/embeddings', { model: 'baai/bge-m3', input: texts })
      const cost = Number((data.usage as { cost?: number } | undefined)?.cost ?? 0)
      spent += cost
      log.push({ feature: 'embed', model: 'baai/bge-m3', ms: Date.now() - t0, costUsd: cost })
      return (data.data as { embedding: number[] }[]).map((d) => new Float32Array(d.embedding))
    },
    async catalog() {
      if (catalog) return catalog
      const res = await fetch(`${BASE}/models`)
      const data = (await res.json()) as { data: Record<string, unknown>[] }
      catalog = data.data.map((m) => {
        const arch = (m.architecture ?? {}) as { input_modalities?: string[]; output_modalities?: string[] }
        const pricing = (m.pricing ?? {}) as { prompt?: string; completion?: string }
        const params = (m.supported_parameters ?? []) as string[]
        return {
          id: String(m.id),
          name: String(m.name ?? m.id),
          provider: String(m.id).split('/')[0] ?? '',
          contextLength: Number(m.context_length ?? 0),
          inputModalities: arch.input_modalities ?? ['text'],
          outputModalities: arch.output_modalities ?? ['text'],
          pricing: { input: Number(pricing.prompt ?? 0) * 1e6, output: Number(pricing.completion ?? 0) * 1e6 },
          supportsTools: params.includes('tools'),
          supportsReasoning: params.includes('reasoning'),
        }
      })
      return catalog
    },
    async getModel(id) {
      return (await client.catalog()).find((m) => m.id === id)
    },
  }
  return client
}
