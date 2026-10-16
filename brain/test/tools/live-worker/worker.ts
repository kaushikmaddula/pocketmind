/**
 * Live harness for the tools module inside real workerd (never deployed; run with `wrangler dev`):
 *   npx wrangler dev -c test/tools/live-worker/wrangler.jsonc --port 8789 [--remote]
 *   POST /run/<tool>        body = tool args JSON → { result, ms, charges }
 *   /v1/library…, /v1/artifacts…  → the module's own routes
 * Runs a stand-in Durable Object with real SQLite, Workers AI (bge-m3) and Browser Rendering, and a minimal
 * OpenRouter ModelClient — the parts core will provide for real.
 */
import { DurableObject } from 'cloudflare:workers'
import type { BrainSettings } from '../../../../shared/protocol'
import type { Db, Env, Files, ModelClient, ModelRequest, ModelResult, Route, RouteContext, RunContext, SqlValue } from '../../../src/contracts'
import { ALL_TOOLS, tools } from '../../../src/tools'

const settings: BrainSettings = {
  timezone: 'Asia/Kolkata',
  ownerName: 'Kaushik',
  locale: 'en-IN',
  currency: 'INR',
  memoryEnabled: true,
  autoLearn: true,
  defaultEffort: 'auto',
  webSearchDefault: 'auto',
  routing: { chat: '', quick: '', coding: '', research: '', writing: '', analysis: '', vision: '', image: '', math: '', planning: '' },
  helperModel: 'google/gemini-2.5-flash-lite',
  criticModel: '',
  budget: { dailyUsd: 2, monthlyUsd: 10, perTaskUsd: 1 },
  briefing: { enabled: false, time: '07:30', sections: [] },
  autoApproveTools: [],
}

function models(env: Env, charges: unknown[]): ModelClient {
  const complete = async (req: ModelRequest): Promise<ModelResult> => {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: req.model, messages: req.messages, max_tokens: req.maxTokens, temperature: req.temperature, plugins: req.plugins, usage: { include: true } }),
    })
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { cost?: number; is_byok?: boolean; cost_details?: { upstream_inference_cost?: number } }; error?: { message: string } }
    if (!res.ok) throw new Error(j.error?.message ?? `HTTP ${res.status}`)
    const cost = (j.usage?.cost ?? 0) + (j.usage?.is_byok ? (j.usage.cost_details?.upstream_inference_cost ?? 0) : 0)
    charges.push({ feature: req.feature, model: req.model, costUsd: cost })
    return { text: j.choices?.[0]?.message?.content ?? '', toolCalls: [], citations: [], images: [], usage: { inputTokens: 0, outputTokens: 0, costUsd: cost }, model: req.model, finishReason: 'stop' }
  }
  return {
    complete,
    async *stream(req) {
      yield { type: 'text', delta: (await complete(req)).text }
    },
    async json<T>(req: ModelRequest) {
      return JSON.parse((await complete(req)).text) as T
    },
    async embed(texts) {
      const out: Float32Array[] = []
      for (let i = 0; i < texts.length; i += 50) {
        const r = (await env.AI.run('@cf/baai/bge-m3' as Parameters<Ai['run']>[0], { text: texts.slice(i, i + 50) } as never)) as { data: number[][] }
        out.push(...r.data.map((v) => new Float32Array(v)))
      }
      return out
    },
    async catalog() {
      return []
    },
    async getModel() {
      return undefined
    },
  }
}

export class ToolsLive extends DurableObject<Env> {
  private db: Db
  private files: Files
  constructor(state: DurableObjectState, env: Env) {
    super(state, env)
    const sql = state.storage.sql
    this.db = {
      all: <T>(q: string, ...p: SqlValue[]) => sql.exec(q, ...p).toArray() as T[],
      one: <T>(q: string, ...p: SqlValue[]) => sql.exec(q, ...p).toArray()[0] as T | undefined,
      run: (q: string, ...p: SqlValue[]) => ({ rowsWritten: sql.exec(q, ...p).rowsWritten }),
      tx: <T>(fn: () => T) => state.storage.transactionSync(fn),
    }
    for (const m of tools.migrations) sql.exec(m)
    sql.exec('CREATE TABLE IF NOT EXISTS live_files (id TEXT PRIMARY KEY, mime TEXT, name TEXT, bytes BLOB)')
    const db = this.db
    this.files = {
      async put(data, meta) {
        const bytes = data instanceof ArrayBuffer ? data : await new Response(data).arrayBuffer()
        const id = `img${Date.now().toString(36)}`
        db.run('INSERT INTO live_files (id, mime, name, bytes) VALUES (?, ?, ?, ?)', id, meta.mime, meta.name, bytes)
        return { id, size: bytes.byteLength }
      },
      async get(id) {
        const r = db.one<{ mime: string; name: string; bytes: ArrayBuffer }>('SELECT * FROM live_files WHERE id = ?', id)
        return r ? { body: new Response(r.bytes).body as ReadableStream, mime: r.mime, name: r.name, size: r.bytes.byteLength } : undefined
      },
      async getBytes(id) {
        return db.one<{ bytes: ArrayBuffer }>('SELECT bytes FROM live_files WHERE id = ?', id)?.bytes
      },
      async delete(id) {
        db.run('DELETE FROM live_files WHERE id = ?', id)
      },
    }
  }

  private runCtx(charges: unknown[]): RunContext {
    const env = this.env
    return {
      env,
      db: this.db,
      kv: () => ({ get: () => undefined, put: () => undefined, delete: () => undefined }),
      files: this.files,
      models: models(env, charges),
      settings: () => settings,
      runId: 'live',
      conversationId: 'live-conv',
      signal: new AbortController().signal,
      incognito: false,
      emit: () => undefined,
      step: () => ({ id: 's', update: () => undefined, done: () => undefined, fail: () => undefined }),
      requestApproval: async () => {
        throw new Error('n/a')
      },
      requestDeviceAction: async () => ({ status: 'pending' }),
      chargeUsage: (feature, model, usage) => void charges.push({ feature, model, costUsd: usage.costUsd }),
      notify: async () => undefined,
      now: () => new Date(),
      tools: () => ALL_TOOLS,
      runAgent: async () => {
        throw new Error('n/a')
      },
    }
  }

  private routeCtx(charges: unknown[]): RouteContext {
    const run = this.runCtx(charges)
    return {
      env: this.env,
      db: this.db,
      kv: run.kv,
      files: this.files,
      models: run.models,
      settings: () => settings,
      updateSettings: () => settings,
      createRun: () => run,
      sse: () => new Response('n/a'),
      waitUntil: (p) => this.ctx.waitUntil(p),
      stopRun: () => false,
      finishRun: () => undefined,
      timers: { set: () => undefined, clear: () => undefined, list: () => [] },
      now: () => new Date(),
    }
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const charges: unknown[] = []
    const started = Date.now()
    try {
      const m = /^\/run\/([a-z_]+)$/.exec(url.pathname)
      if (m && req.method === 'POST') {
        const tool = ALL_TOOLS.find((t) => t.name === m[1])
        if (!tool) return Response.json({ error: 'unknown tool' }, { status: 404 })
        const args = (await req.json()) as Record<string, unknown>
        const result = await tool.run(args, this.runCtx(charges))
        return Response.json({ tool: tool.name, title: tool.title?.(args), ms: Date.now() - started, charges, result })
      }
      for (const r of tools.routes) {
        const params = match(r, req.method, url.pathname)
        if (params) return await r.handler(req, params, this.routeCtx(charges))
      }
      return Response.json({ error: 'not found' }, { status: 404 })
    } catch (e) {
      return Response.json({ error: (e as Error).message, stack: (e as Error).stack?.split('\n').slice(0, 5), ms: Date.now() - started, charges }, { status: 500 })
    }
  }
}

function match(r: Route, method: string, path: string): Record<string, string> | undefined {
  if (r.method !== method) return undefined
  const a = r.path.split('/')
  const b = path.split('/')
  if (a.length !== b.length) return undefined
  const params: Record<string, string> = {}
  for (let i = 0; i < a.length; i++) {
    const seg = a[i] as string
    if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(b[i] as string)
    else if (seg !== b[i]) return undefined
  }
  return params
}

/** No storage: for `wrangler dev --remote` (real Cloudflare egress), which no longer supports Durable Objects. */
const noDb: Db = {
  all: () => {
    throw new Error('no db on the edge route')
  },
  one: () => {
    throw new Error('no db on the edge route')
  },
  run: () => {
    throw new Error('no db on the edge route')
  },
  tx: (fn) => fn(),
}

export default {
  async fetch(req: Request, env: Env & { TOOLS_LIVE: DurableObjectNamespace<ToolsLive> }): Promise<Response> {
    const m = /^\/edge\/([a-z_]+)$/.exec(new URL(req.url).pathname)
    if (m && req.method === 'POST') {
      const tool = ALL_TOOLS.find((t) => t.name === m[1])
      if (!tool) return Response.json({ error: 'unknown tool' }, { status: 404 })
      const charges: unknown[] = []
      const started = Date.now()
      const args = (await req.json()) as Record<string, unknown>
      const ctx = { ...edgeCtx(env, charges) }
      try {
        const result = await tool.run(args, ctx)
        return Response.json({ tool: tool.name, title: tool.title?.(args), ms: Date.now() - started, charges, colo: (req as { cf?: { colo?: string } }).cf?.colo, result })
      } catch (e) {
        return Response.json({ error: (e as Error).message, ms: Date.now() - started, charges }, { status: 500 })
      }
    }
    return env.TOOLS_LIVE.get(env.TOOLS_LIVE.idFromName('owner')).fetch(req)
  },
}

function edgeCtx(env: Env, charges: unknown[]): RunContext {
  const files: Files = {
    put: async (d) => ({ id: 'edge-file', size: d instanceof ArrayBuffer ? d.byteLength : 0 }),
    get: async () => undefined,
    getBytes: async () => undefined,
    delete: async () => undefined,
  }
  return {
    env,
    db: noDb,
    kv: () => ({ get: () => undefined, put: () => undefined, delete: () => undefined }),
    files,
    models: models(env, charges),
    settings: () => settings,
    runId: 'edge',
    signal: new AbortController().signal,
    incognito: false,
    emit: () => undefined,
    step: () => ({ id: 's', update: () => undefined, done: () => undefined, fail: () => undefined }),
    requestApproval: async () => {
      throw new Error('n/a')
    },
    requestDeviceAction: async () => ({ status: 'pending' }),
    chargeUsage: (feature, model, usage) => void charges.push({ feature, model, costUsd: usage.costUsd }),
    notify: async () => undefined,
    now: () => new Date(),
    tools: () => ALL_TOOLS,
    runAgent: async () => {
      throw new Error('n/a')
    },
  }
}
