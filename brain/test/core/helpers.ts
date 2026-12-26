/** Test helpers: authenticated calls into the real Worker + DO, a scripted fake OpenRouter, SSE readers. */
import { GENERATION_MODEL } from '../../src/core/generation'
import { env, exports } from 'cloudflare:workers'
import { runInDurableObject } from 'cloudflare:test'
import { vi } from 'vitest'
import type { BrainEvent } from '../../../shared/protocol'
import type { Brain } from '../../src/core/brain'
import type { BrainCore } from '../../src/core/core'

/** The Worker's default export (fetch handler), as the runtime runs it. */
export const worker = (exports as unknown as { default: { fetch(req: Request): Promise<Response> } }).default

export const TOKEN = 'test-owner-token'
export const BASE = 'https://brain.test'

export function api(path: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${TOKEN}`)
  let body = init.body
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json')
    body = JSON.stringify(init.json)
  }
  return worker.fetch(new Request(`${BASE}${path}`, { ...init, headers, body }))
}

export async function apiJson<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const res = await api(path, init)
  const text = await res.text()
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status}: ${text}`)
  return JSON.parse(text) as T
}

export function brainStub(): DurableObjectStub {
  const ns = (env as unknown as { BRAIN: DurableObjectNamespace }).BRAIN
  return ns.get(ns.idFromName('owner'))
}

export function withCore<R>(fn: (core: BrainCore) => R | Promise<R>): Promise<R> {
  return runInDurableObject(brainStub(), (instance: Brain) => fn(instance.core))
}

/** Waits until every background run / afterTurn in the DO has settled. */
export function idle(): Promise<void> {
  return withCore((core) => core.idle())
}

// ───────────── SSE ─────────────

export interface SeqEvent {
  seq?: number
  event: BrainEvent
}

/** Reads a Brain SSE response. `until` returning true cancels the stream early (simulates the client dropping). */
export async function readEvents(res: Response, until?: (e: SeqEvent, all: SeqEvent[]) => boolean): Promise<SeqEvent[]> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  const out: SeqEvent[] = []
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i)
      buf = buf.slice(i + 2)
      let seq: number | undefined
      let data = ''
      for (const line of block.split('\n')) {
        if (line.startsWith('id: ')) seq = Number(line.slice(4))
        else if (line.startsWith('data: ')) data += line.slice(6)
      }
      if (!data) continue
      const e: SeqEvent = { seq, event: JSON.parse(data) as BrainEvent }
      out.push(e)
      if (until?.(e, out)) {
        await reader.cancel()
        return out
      }
    }
  }
  return out
}

export function textOf(events: SeqEvent[]): string {
  let t = ''
  for (const { event } of events) {
    if (event.type === 'text') t += event.delta
    else if (event.type === 'replace') t = event.text
  }
  return t
}

// ───────────── fake OpenRouter ─────────────

export type Chunk = Record<string, unknown>

export interface Scripted {
  chunks: Chunk[]
  /** delay before each chunk */
  delayMs?: number
  status?: number
  errorBody?: unknown
}

export const usageChunk = (cost = 0.001, input = 100, output = 20): Chunk => ({
  choices: [],
  usage: { prompt_tokens: input, completion_tokens: output, cost },
  model: GENERATION_MODEL,
})

export function textReply(text: string, opts: { cost?: number; pieces?: number } = {}): Chunk[] {
  const pieces = opts.pieces ?? 4
  const size = Math.ceil(text.length / pieces)
  const chunks: Chunk[] = []
  for (let i = 0; i < text.length; i += size) chunks.push({ choices: [{ delta: { content: text.slice(i, i + size) } }], model: GENERATION_MODEL })
  chunks.push({ choices: [{ delta: {}, finish_reason: 'stop' }], model: GENERATION_MODEL })
  chunks.push(usageChunk(opts.cost))
  return chunks
}

export function toolCallReply(calls: { id: string; name: string; args: unknown }[], cost = 0.001): Chunk[] {
  const chunks: Chunk[] = []
  calls.forEach((c, index) => {
    const args = JSON.stringify(c.args)
    const half = Math.floor(args.length / 2)
    chunks.push({ choices: [{ delta: { tool_calls: [{ index, id: c.id, type: 'function', function: { name: c.name, arguments: args.slice(0, half) } }] } }] })
    chunks.push({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: args.slice(half) } }] } }] })
  })
  chunks.push({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
  chunks.push(usageChunk(cost))
  return chunks
}

const CATALOG = {
  data: [
    {
      id: GENERATION_MODEL,
      name: 'Test Model',
      context_length: 128000,
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      pricing: { prompt: '0.000001', completion: '0.000002' },
      supported_parameters: ['tools', 'tool_choice', 'max_tokens'],
    },
  ],
}

export interface FakeOpenRouter {
  /** Scripted request bodies, excluding automatic background work. */
  requests: Record<string, any>[]
  push(...s: Scripted[]): void
  restore(): void
}

// Chat scripts describe the actual reply. Helpers now share the same model id as chat, so
// answer their schemas independently to avoid consuming a turn's scripted response.
function helperReply(body: Record<string, any>): Scripted | undefined {
  const schema = body.response_format?.json_schema?.name
  const system = String(body.messages?.[0]?.content ?? '')
  const replies: Record<string, unknown> = {
    route: { taskType: 'chat', complexity: 'medium', freshFacts: false, tools: [], accounts: [], highStakes: false, deepResearch: false, reason: 'Conversation' },
    memory_ops: { add: [], update: [], delete: [] },
    memory_curation: { merges: [], deletes: [] },
    style_card: { rules: [], examples: [] },
    review: { verdict: 'pass', issues: [] },
  }
  if (Object.hasOwn(replies, schema)) return { chunks: textReply(JSON.stringify(replies[schema]), { cost: 0 }) }
  // Preserve the quick title and use local compaction.
  if (system.startsWith('Write a short, specific title') || system.startsWith('You condense the older part')) {
    return { chunks: textReply('', { cost: 0 }) }
  }
}

/** Replaces global fetch for openrouter.ai (catalog + scripted chat completions); other URLs pass through. */
export function fakeOpenRouter(...script: Scripted[]): FakeOpenRouter {
  const queue = [...script]
  const requests: Record<string, any>[] = []
  const original = globalThis.fetch
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith('https://openrouter.ai/api/v1/models')) return Response.json(CATALOG)
    if (url.startsWith('https://openrouter.ai/api/v1/chat/completions')) {
      const body = JSON.parse(String(init?.body ?? '{}'))
      const helper = helperReply(body)
      if (!helper) requests.push(body)
      const next = helper ?? queue.shift()
      if (!next) return Response.json({ error: { message: 'no scripted reply left', code: 500 } }, { status: 500 })
      if (next.status && next.status >= 400) return Response.json(next.errorBody ?? { error: { message: 'scripted failure' } }, { status: next.status })
      const signal = init?.signal
      const enc = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const c of next.chunks) {
            if (next.delayMs) await new Promise((r) => setTimeout(r, next.delayMs))
            if (signal?.aborted) {
              controller.error(new DOMException('aborted', 'AbortError'))
              return
            }
            controller.enqueue(enc.encode(`data: ${JSON.stringify(c)}\n\n`))
          }
          controller.enqueue(enc.encode('data: [DONE]\n\n'))
          controller.close()
        },
      })
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
    }
    if (url.startsWith('https://exp.host/')) return Response.json({ data: [] })
    return original(input as RequestInfo, init)
  })
  return {
    requests,
    push: (...s) => queue.push(...s),
    restore: () => spy.mockRestore(),
  }
}
