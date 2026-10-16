/**
 * Test doubles for the Brain contracts: a real SQLite Db (node:sqlite), an in-memory RunContext/RouteContext,
 * a scriptable ModelClient, and a thin agent loop that behaves like core's (tool calls → tools → final text).
 */
import { DatabaseSync } from 'node:sqlite'
import type {
  ApprovalRequest,
  BrainEvent,
  BrainSettings,
  ChatMessage,
  Db,
  Env,
  Files,
  Kv,
  LoopOptions,
  LoopResult,
  ModelChunk,
  ModelClient,
  ModelRequest,
  ModelResult,
  RouteContext,
  RunContext,
  SqlValue,
  Step,
  StepKind,
  Tool,
  Usage,
} from '../../../src/contracts'
import type { Approval, Citation, DeviceAction, DeviceActionKind, DeviceActionResult, Message } from '../../../../shared/protocol'
import { modules } from '../../../src/modules'
export { fakeCore, memMessages } from './core'

export function makeDb(): Db {
  const sqlite = new DatabaseSync(':memory:')
  const norm = (params: SqlValue[]) => params.map((p) => (p instanceof ArrayBuffer ? new Uint8Array(p) : p))
  const db: Db = {
    all: <T>(sql: string, ...params: SqlValue[]) => sqlite.prepare(sql).all(...norm(params)) as T[],
    one: <T>(sql: string, ...params: SqlValue[]) => sqlite.prepare(sql).get(...norm(params)) as T | undefined,
    run: (sql: string, ...params: SqlValue[]) => ({ rowsWritten: Number(sqlite.prepare(sql).run(...norm(params)).changes) }),
    tx: <T>(fn: () => T): T => {
      sqlite.exec('BEGIN')
      try {
        const r = fn()
        sqlite.exec('COMMIT')
        return r
      } catch (e) {
        sqlite.exec('ROLLBACK')
        throw e
      }
    },
  }
  return db
}

/** db with every module's migrations applied (agents + connectors are what we test). */
export function migratedDb(): Db {
  const db = makeDb()
  for (const m of modules) for (const sql of m.migrations) db.run(sql)
  return db
}

export function makeKv(): (ns: string) => Kv {
  const stores = new Map<string, Map<string, unknown>>()
  return (ns) => {
    let s = stores.get(ns)
    if (!s) stores.set(ns, (s = new Map()))
    const store = s
    return {
      get: <T>(k: string) => store.get(k) as T | undefined,
      put: (k, v) => void store.set(k, structuredClone(v)),
      delete: (k) => void store.delete(k),
    }
  }
}

export const TEST_SECRETS_KEY = 'a'.repeat(64)

export function testSettings(patch: Partial<BrainSettings> = {}): BrainSettings {
  return {
    timezone: 'Asia/Kolkata',
    ownerName: 'Kaushik',
    locale: 'en-IN',
    currency: 'INR',
    memoryEnabled: true,
    autoLearn: true,
    defaultEffort: 'auto',
    webSearchDefault: 'auto',
    routing: {
      chat: 'test/chat',
      quick: 'test/quick',
      coding: 'test/coder',
      research: 'test/researcher',
      writing: 'test/writer',
      analysis: 'test/analyst',
      vision: 'test/vision',
      image: 'test/image',
      math: 'test/math',
      planning: 'test/planner',
    },
    helperModel: 'test/helper',
    criticModel: 'test/critic',
    budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 1 },
    briefing: { enabled: false, time: '07:30', sections: ['calendar', 'mail', 'weather', 'dev', 'tasks', 'interests'] },
    autoApproveTools: [],
    ...patch,
  }
}

export const usage = (costUsd = 0.001, inputTokens = 100, outputTokens = 50): Usage => ({ inputTokens, outputTokens, costUsd })

export function result(text: string, extra: Partial<ModelResult> = {}): ModelResult {
  return { text, toolCalls: [], citations: [], images: [], usage: usage(), model: 'test/model', finishReason: 'stop', ...extra }
}

export type Responder = (req: ModelRequest) => ModelResult | Promise<ModelResult> | { json: unknown }

/** Scriptable model client: one responder sees every request (complete, stream and json). */
export class FakeModels implements ModelClient {
  calls: ModelRequest[] = []
  constructor(public responder: Responder) {}

  private async answer(req: ModelRequest): Promise<ModelResult | { json: unknown }> {
    this.calls.push(req)
    return this.responder(req)
  }

  async complete(req: ModelRequest): Promise<ModelResult> {
    const r = await this.answer(req)
    if ('json' in r) return result(JSON.stringify(r.json))
    return r
  }

  async *stream(req: ModelRequest): AsyncIterable<ModelChunk> {
    const r = await this.complete(req)
    // two chunks so tests see streaming
    const mid = Math.ceil(r.text.length / 2)
    if (r.text) yield { type: 'text', delta: r.text.slice(0, mid) }
    if (r.text.length > mid) yield { type: 'text', delta: r.text.slice(mid) }
    for (const call of r.toolCalls) yield { type: 'tool_call', call }
    if (r.citations.length) yield { type: 'citations', citations: r.citations }
    yield { type: 'usage', usage: r.usage, model: r.model }
    yield { type: 'finish', reason: r.toolCalls.length ? 'tool_calls' : 'stop' }
  }

  async json<T>(req: ModelRequest & { responseSchema: { name: string; schema: Record<string, unknown> } }): Promise<T> {
    const r = await this.answer(req)
    if ('json' in r) return r.json as T
    return JSON.parse(r.text) as T
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map(() => new Float32Array(4))
  }
  async catalog() {
    return []
  }
  async getModel() {
    return undefined
  }
}

export interface FakeRun extends RunContext {
  events: BrainEvent[]
  steps: Map<string, Step>
  approvals: ApprovalRequest[]
  deviceActions: { kind: DeviceActionKind; title: string; params: DeviceAction['params'] }[]
  notifications: { title: string; body: string; data?: Record<string, string> }[]
  charges: { feature: string; model: string; usage: Usage }[]
  controller: AbortController
}

export interface FakeOpts {
  db?: Db
  env?: Partial<Env>
  settings?: BrainSettings
  models?: ModelClient
  tools?: Tool[]
  /** decide approvals; default approve. Return an object to pass edits. */
  approve?: (req: ApprovalRequest) => boolean | { edits: Record<string, string> }
  device?: (kind: DeviceActionKind, params: DeviceAction['params']) => DeviceActionResult | { status: 'pending' }
  now?: () => Date
  conversationId?: string
  taskId?: string
  runId?: string
  kv?: (ns: string) => Kv
}

let stepSeq = 0

export const fakeFiles: Files = {
  async put(_d, meta) {
    return { id: `file-${meta.name}`, size: 1 }
  },
  async get() {
    return undefined
  },
  async getBytes() {
    return undefined
  },
  async delete() {},
}

export function fakeRun(opts: FakeOpts = {}): FakeRun {
  const db = opts.db ?? migratedDb()
  const settings = opts.settings ?? testSettings()
  const events: BrainEvent[] = []
  const steps = new Map<string, Step>()
  const controller = new AbortController()
  const now = opts.now ?? (() => new Date())
  const run: FakeRun = {
    env: { SECRETS_KEY: TEST_SECRETS_KEY, OWNER_TOKEN: 'owner', OPENROUTER_API_KEY: 'x', ...(opts.env ?? {}) } as Env,
    db,
    kv: opts.kv ?? makeKv(),
    files: fakeFiles,
    models: opts.models ?? new FakeModels(() => result('ok')),
    settings: () => settings,
    runId: opts.runId ?? 'run-1',
    conversationId: opts.conversationId,
    taskId: opts.taskId,
    signal: controller.signal,
    incognito: false,
    events,
    steps,
    approvals: [],
    deviceActions: [],
    notifications: [],
    charges: [],
    controller,
    emit(e) {
      events.push(e)
      if (e.type === 'step') steps.set(e.step.id, e.step)
    },
    step(kind: StepKind, title: string, o?: { name?: string; parentId?: string; model?: string }) {
      const id = `step-${++stepSeq}`
      const s: Step = { id, kind, title, status: 'running', name: o?.name, parentId: o?.parentId, model: o?.model, startedAt: now().getTime() }
      run.emit({ type: 'step', step: s })
      const upd = (patch: Partial<Step>) => run.emit({ type: 'step', step: { ...(steps.get(id) as Step), ...patch } })
      return {
        id,
        update: (p) => upd(p),
        done: (detail) => upd({ status: 'done', detail, endedAt: now().getTime() }),
        fail: (detail) => upd({ status: 'error', detail, endedAt: now().getTime() }),
      }
    },
    async requestApproval(req) {
      run.approvals.push(req)
      const d = opts.approve ? opts.approve(req) : true
      const approved = d !== false
      const edits = typeof d === 'object' ? d.edits : undefined
      const approval: Approval = { id: `appr-${run.approvals.length}`, tool: req.tool, title: req.title, preview: req.preview, risk: req.risk, status: approved ? 'approved' : 'rejected', createdAt: now().getTime() }
      return { approved, edits, approval }
    },
    async requestDeviceAction(kind, title, params) {
      run.deviceActions.push({ kind, title, params })
      return opts.device ? opts.device(kind, params) : { status: 'pending' as const }
    },
    chargeUsage(feature, model, u) {
      run.charges.push({ feature, model, usage: u })
    },
    async notify(title, body, data) {
      run.notifications.push({ title, body, data })
    },
    now,
    tools: () => (opts.tools ?? []).filter((t) => !t.available || t.available(run)),
    runAgent: async () => {
      throw new Error('use agents.hooks.runAgent in tests')
    },
  }
  return run
}

export interface FakeRoute extends RouteContext {
  createRun(opts: { taskId?: string; conversationId?: string; incognito?: boolean }): FakeRun
  runs: FakeRun[]
  timerMap: Map<string, number>
  pending: Promise<unknown>[]
  sseCalls: { runId: string; after?: number }[]
  /** waits for all background work */
  settle(): Promise<void>
}

export function fakeRoute(opts: FakeOpts = {}): FakeRoute {
  const db = opts.db ?? migratedDb()
  let settings = opts.settings ?? testSettings()
  const kv = opts.kv ?? makeKv()
  const timerMap = new Map<string, number>()
  const runs: FakeRun[] = []
  const pending: Promise<unknown>[] = []
  const now = opts.now ?? (() => new Date())
  const models = opts.models ?? new FakeModels(() => result('ok'))
  let runSeq = 0
  const rc: FakeRoute = {
    env: { SECRETS_KEY: TEST_SECRETS_KEY, OWNER_TOKEN: 'owner', OPENROUTER_API_KEY: 'x', ...(opts.env ?? {}) } as Env,
    db,
    kv,
    files: fakeFiles,
    models,
    settings: () => settings,
    updateSettings(patch) {
      settings = { ...settings, ...patch }
      return settings
    },
    createRun(o) {
      const r = fakeRun({ ...opts, models, db, kv, settings, now, conversationId: o.conversationId, taskId: o.taskId, runId: `run-${++runSeq}` })
      // settings may change after creation
      r.settings = () => settings
      runs.push(r)
      return r
    },
    sse(runId, after) {
      rc.sseCalls.push({ runId, after })
      return new Response('sse', { headers: { 'content-type': 'text/event-stream' } })
    },
    waitUntil(p) {
      pending.push(p.catch(() => {}))
    },
    stopRun(runId) {
      const r = runs.find((x) => x.runId === runId)
      r?.controller.abort()
      return !!r
    },
    finishRun() {},
    timers: {
      set: (k, at) => void timerMap.set(k, at),
      clear: (k) => void timerMap.delete(k),
      list: (prefix) => [...timerMap.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, at]) => ({ key, at })),
    },
    now,
    runs,
    timerMap,
    pending,
    sseCalls: [],
    async settle() {
      for (let i = 0; i < 5; i++) await Promise.all(pending)
    },
  }
  return rc
}

/** Builds a Request for a route test. */
export function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://brain.test${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/** Finds a module route by method + path pattern and calls it with params extracted from the concrete path. */
export async function call(routes: { method: string; path: string; handler: (r: Request, p: Record<string, string>, c: RouteContext) => Promise<Response> | Response }[], rc: RouteContext, method: string, path: string, body?: unknown): Promise<Response> {
  const url = new URL(`https://brain.test${path}`)
  const parts = url.pathname.split('/')
  // prefer literal segments over :params (e.g. /schedules/preview before /schedules/:id)
  const candidates = routes
    .filter((r) => r.method === method && r.path.split('/').length === parts.length)
    .map((r) => {
      const segs = r.path.split('/')
      const params: Record<string, string> = {}
      let score = 0
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i] as string
        if (s.startsWith(':')) params[s.slice(1)] = decodeURIComponent(parts[i] ?? '')
        else if (s === parts[i]) score++
        else return undefined
      }
      return { r, params, score }
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => b.score - a.score)
  const hit = candidates[0]
  if (!hit) throw new Error(`no route ${method} ${path}`)
  return hit.r.handler(req(method, path, body), hit.params, rc)
}

/**
 * Runs one tool call through core's real loop (so draft/act tools get the real approval gate: preview, editable,
 * edits merged into args) and returns the tool message the model would see.
 */
export async function viaLoop(ctx: FakeRun, tool: Tool, args: Record<string, unknown>): Promise<string> {
  const { runAgentLoopImpl } = await import('../../../src/core/loop')
  let n = 0
  const models = new FakeModels((r) => {
    if (n++ === 0) return result('', { toolCalls: [{ id: 'call-1', type: 'function', function: { name: tool.name, arguments: JSON.stringify(args) } }], model: r.model })
    return result('done', { model: r.model })
  })
  const loopCtx = Object.assign(Object.create(Object.getPrototypeOf(ctx)), ctx, { models }) as FakeRun
  const out = await runAgentLoopImpl(loopCtx, { model: 'test/loop', messages: [{ role: 'user', content: 'go' }], tools: [tool], feature: 'test', streamToOwner: false })
  const msg = out.transcript.find((m) => m.role === 'tool')
  return msg && msg.role === 'tool' ? msg.content : ''
}
