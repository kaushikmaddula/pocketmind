/**
 * Thin OpenRouter ModelClient for live proofs before core's client lands. Real HTTP, real streaming (SSE),
 * structured output via response_format json_schema, usage with cost. Not used in production.
 */
import type { Citation } from '../../../../shared/protocol'
import type { ChatMessage, ModelChunk, ModelClient, ModelRequest, ModelResult, Tool, ToolCall, Usage } from '../../../src/contracts'

interface OrUsage {
  prompt_tokens?: number
  completion_tokens?: number
  cost?: number
  completion_tokens_details?: { reasoning_tokens?: number }
}

const toUsage = (u: OrUsage | undefined): Usage => ({
  inputTokens: u?.prompt_tokens ?? 0,
  outputTokens: u?.completion_tokens ?? 0,
  reasoningTokens: u?.completion_tokens_details?.reasoning_tokens,
  costUsd: u?.cost ?? 0,
})

function citationsFrom(annotations: unknown): Citation[] {
  if (!Array.isArray(annotations)) return []
  return annotations
    .filter((a): a is { type: string; url_citation: { url: string; title?: string; content?: string } } => a?.type === 'url_citation')
    .map((a) => ({ url: a.url_citation.url, title: a.url_citation.title, snippet: a.url_citation.content?.slice(0, 300) }))
}

export class LiveModels implements ModelClient {
  spent = 0
  calls = 0
  constructor(private readonly key: string) {}

  private body(req: ModelRequest, stream: boolean) {
    return {
      model: req.model,
      messages: req.messages,
      tools: req.tools,
      tool_choice: req.toolChoice,
      max_tokens: req.maxTokens,
      temperature: req.temperature,
      plugins: req.plugins,
      reasoning: req.reasoning ?? { effort: 'low', exclude: true },
      usage: { include: true },
      stream,
      ...(req.responseSchema ? { response_format: { type: 'json_schema', json_schema: { name: req.responseSchema.name, strict: true, schema: req.responseSchema.schema } } } : {}),
    }
  }

  private async post(req: ModelRequest, stream: boolean): Promise<Response> {
    this.calls++
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json', 'x-title': 'PocketMind Brain (agents live test)' },
      body: JSON.stringify(this.body(req, stream)),
      signal: req.signal,
    })
    if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`)
    return res
  }

  async complete(req: ModelRequest): Promise<ModelResult> {
    const res = await this.post(req, false)
    const data = (await res.json()) as { model: string; choices: { message: { content: string | null; tool_calls?: ToolCall[]; annotations?: unknown }; finish_reason: string }[]; usage?: OrUsage }
    const msg = data.choices[0]?.message
    const usage = toUsage(data.usage)
    this.spent += usage.costUsd
    return {
      text: msg?.content ?? '',
      toolCalls: (msg?.tool_calls ?? []).map((c) => ({ id: c.id, type: 'function', function: { name: c.function.name, arguments: c.function.arguments || '{}' } })),
      citations: citationsFrom(msg?.annotations),
      images: [],
      usage,
      model: data.model,
      finishReason: data.choices[0]?.finish_reason ?? 'stop',
    }
  }

  async *stream(req: ModelRequest): AsyncIterable<ModelChunk> {
    const res = await this.post(req, true)
    const reader = (res.body as ReadableStream<Uint8Array>).getReader()
    const dec = new TextDecoder()
    let buf = ''
    let model = req.model
    const calls = new Map<number, ToolCall>()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (payload === '[DONE]') continue
        const chunk = JSON.parse(payload) as { model?: string; choices?: { delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[]; annotations?: unknown } }[]; usage?: OrUsage }
        if (chunk.model) model = chunk.model
        const delta = chunk.choices?.[0]?.delta
        if (delta?.content) yield { type: 'text', delta: delta.content }
        for (const tc of delta?.tool_calls ?? []) {
          const cur = calls.get(tc.index) ?? { id: tc.id ?? `call_${tc.index}`, type: 'function' as const, function: { name: '', arguments: '' } }
          if (tc.function?.name) cur.function.name += tc.function.name
          if (tc.function?.arguments) cur.function.arguments += tc.function.arguments
          calls.set(tc.index, cur)
        }
        const cites = citationsFrom(delta?.annotations)
        if (cites.length) yield { type: 'citations', citations: cites }
        if (chunk.usage) {
          const usage = toUsage(chunk.usage)
          this.spent += usage.costUsd
          yield { type: 'usage', usage, model }
        }
      }
    }
    for (const call of calls.values()) yield { type: 'tool_call', call }
    yield { type: 'finish', reason: calls.size ? 'tool_calls' : 'stop' }
  }

  async json<T>(req: ModelRequest & { responseSchema: { name: string; schema: Record<string, unknown> } }): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const r = await this.complete(req)
      try {
        const text = r.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')
        return JSON.parse(text) as T
      } catch (err) {
        if (attempt >= 1) throw err
      }
    }
  }

  async embed(): Promise<Float32Array[]> {
    return []
  }
  async catalog() {
    return []
  }
  async getModel() {
    return undefined
  }
}

/** web_search stand-in for the live proof (tools module provides the real one): OpenRouter's web plugin. */
export function liveSearchTool(models: LiveModels): Tool {
  return {
    name: 'web_search',
    description: 'Search the web. Returns a short digest of results with source URLs.',
    parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
    risk: 'read',
    title: (a) => `Searching: ${String(a.query)}`,
    async run(args) {
      const r = await models.complete({
        model: 'google/gemini-2.5-flash-lite',
        feature: 'web_search',
        plugins: [{ id: 'web', max_results: 4 }],
        maxTokens: 700,
        messages: [{ role: 'user', content: `Search the web and list the key facts (with numbers and dates) for: ${String(args.query)}. One bullet per fact with its source URL.` }] as ChatMessage[],
      })
      return { content: `${r.text}\n\nSources:\n${r.citations.map((c) => `- ${c.title ?? ''} ${c.url}`).join('\n')}`, citations: r.citations }
    },
  }
}
