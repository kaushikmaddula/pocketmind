/**
 * Test doubles for the harness: a real SQLite Db (node:sqlite, same SQL dialect as Durable Object SQLite), an
 * in-memory Kv, a scripted ModelClient with deterministic bag-of-words embeddings, and Run/Route contexts.
 */
import { DatabaseSync } from 'node:sqlite'
import type { BrainEvent, BrainSettings, Message } from '../../../shared/protocol'
import type {
  ChatMessage,
  Db,
  Kv,
  ModelClient,
  ModelRequest,
  ModelResult,
  RouteContext,
  RunContext,
  SqlValue,
  StepHandle,
  Timers,
  Tool,
} from '../../src/contracts'
import { harness } from '../../src/harness'
import { DEFAULT_ROUTING } from '../../src/core/settings'

const param = (v: SqlValue) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)

export function fakeDb(): Db {
  const sql = new DatabaseSync(':memory:')
  const db: Db = {
    all: <T>(q: string, ...params: SqlValue[]) => sql.prepare(q).all(...params.map(param)) as T[],
    one: <T>(q: string, ...params: SqlValue[]) => sql.prepare(q).get(...params.map(param)) as T | undefined,
    run: (q: string, ...params: SqlValue[]) => ({ rowsWritten: Number(sql.prepare(q).run(...params.map(param)).changes) }),
    tx: <T>(fn: () => T) => {
      sql.exec('BEGIN')
      try {
        const out = fn()
        sql.exec('COMMIT')
        return out
      } catch (err) {
        sql.exec('ROLLBACK')
        throw err
      }
    },
  }
  for (const m of harness.migrations) db.run(m)
  return db
}

export function fakeKv(): (ns: string) => Kv {
  const stores = new Map<string, Map<string, unknown>>()
  return (ns) => {
    const s = stores.get(ns) ?? new Map<string, unknown>()
    stores.set(ns, s)
    return {
      get: <T>(k: string) => (s.has(k) ? (structuredClone(s.get(k)) as T) : undefined),
      put: <T>(k: string, v: T) => void s.set(k, structuredClone(v)),
      delete: (k: string) => void s.delete(k),
    }
  }
}

const DIMS = 1024

function hash(word: string): number {
  let h = 2166136261
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619)
  return Math.abs(h) % DIMS
}

/**
 * Deterministic embedding: hashed bag of (lightly stemmed) words plus a constant component, so unrelated texts score
 * around 0.3–0.4 and texts sharing words score higher, mimicking bge-m3's compressed range.
 */
export function fakeEmbed(text: string): Float32Array {
  const v = new Float32Array(DIMS)
  v[0] = 1.2
  for (const w of text.toLowerCase().split(/[^a-z0-9₹]+/)) {
    if (w.length < 3) continue
    const stem = w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w
    v[1 + (hash(stem) % (DIMS - 1))]! += 1
  }
  return v
}

export interface ModelCall {
  kind: 'complete' | 'json'
  req: ModelRequest
}

export interface FakeModels extends ModelClient {
  calls: ModelCall[]
  embedCalls: string[][]
  /** per-feature scripted JSON replies (value or function of the request) */
  jsonReplies: Record<string, unknown>
  textReplies: Record<string, string | ((req: ModelRequest) => string)>
  failEmbed: boolean
  failJson: Set<string>
}

const usage = { inputTokens: 10, outputTokens: 10, costUsd: 0 }

export function fakeModels(): FakeModels {
  const m: FakeModels = {
    calls: [],
    embedCalls: [],
    jsonReplies: {},
    textReplies: {},
    failEmbed: false,
    failJson: new Set(),
    async *stream() {
      throw new Error('stream not used by the harness')
    },
    async complete(req): Promise<ModelResult> {
      m.calls.push({ kind: 'complete', req })
      const reply = m.textReplies[req.feature]
      const text = typeof reply === 'function' ? reply(req) : (reply ?? JSON.stringify(m.jsonReplies[req.feature] ?? {}))
      return { text, toolCalls: [], citations: [], images: [], usage, model: req.model, finishReason: 'stop' }
    },
    async json<T>(req: ModelRequest): Promise<T> {
      m.calls.push({ kind: 'json', req })
      if (m.failJson.has(req.feature)) throw new Error(`json failed for ${req.feature}`)
      const reply = m.jsonReplies[req.feature]
      if (reply === undefined) throw new Error(`no scripted json for ${req.feature}`)
      return (typeof reply === 'function' ? (reply as (r: ModelRequest) => unknown)(req) : structuredClone(reply)) as T
    },
    async embed(texts) {
      m.embedCalls.push(texts)
      if (m.failEmbed) throw new Error('embed down')
      return texts.map(fakeEmbed)
    },
    async catalog() {
      return []
    },
    async getModel(id) {
      return {
        id,
        name: id,
        provider: id.split('/')[0] ?? '',
        contextLength: 100_000,
        inputModalities: id.includes('haiku') ? ['text'] : ['text', 'image'],
        outputModalities: ['text'],
        pricing: { input: 1, output: 1 },
        supportsTools: true,
        supportsReasoning: !id.includes('haiku'),
      }
    },
  }
  return m
}

export function testSettings(patch: Partial<BrainSettings> = {}): BrainSettings {
  return {
    timezone: 'Asia/Kolkata',
    locale: 'en-IN',
    currency: 'INR',
    memoryEnabled: true,
    autoLearn: true,
    defaultEffort: 'auto',
    webSearchDefault: 'auto',
    routing: DEFAULT_ROUTING,
    helperModel: 'openai/gpt-6-luna',
    criticModel: 'openai/gpt-6.1-sol',
    budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 1 },
    briefing: { enabled: false, time: '07:30', sections: [] },
    autoApproveTools: [],
    ...patch,
  }
}

export const NOW = new Date('2026-10-16T14:07:00Z')

/** Names of tools other modules will register (for router filtering tests). */
export const OTHER_TOOLS = [
  'web_search',
  'web_fetch',
  'run_code',
  'search_chats',
  'search_library',
  'read_library_item',
  'read_attachment',
  'generate_image',
  'create_artifact',
  'update_artifact',
  'weather',
  'convert_currency',
  'get_time',
  'spawn_agents',
  'deep_research',
  'create_schedule',
  'list_tasks',
  'create_reminder',
  'set_alarm',
  'github_list_repos',
  'github_get_pr',
  'vercel_list_deployments',
  'gmail_search',
]

export interface TestRunContext extends RunContext {
  models: FakeModels
  events: BrainEvent[]
  steps: { kind: string; title: string; detail?: string }[]
}

export function fakeRunContext(opts: { db?: Db; kv?: (ns: string) => Kv; models?: FakeModels; settings?: Partial<BrainSettings>; incognito?: boolean; tools?: string[] } = {}): TestRunContext {
  const db = opts.db ?? fakeDb()
  const models = opts.models ?? fakeModels()
  const kv = opts.kv ?? fakeKv()
  const settings = testSettings(opts.settings)
  const events: BrainEvent[] = []
  const steps: TestRunContext['steps'] = []
  const toolNames = opts.tools ?? OTHER_TOOLS
  const stub = (name: string): Tool => ({ name, description: name, parameters: {}, risk: 'read', run: async () => ({ content: '' }) })
  const ctx: TestRunContext = {
    env: {} as RunContext['env'],
    db,
    kv,
    files: {} as RunContext['files'],
    models,
    settings: () => settings,
    runId: 'run1',
    conversationId: 'conv1',
    signal: new AbortController().signal,
    incognito: !!opts.incognito,
    emit: (e) => void events.push(e),
    step(kind, title) {
      const s = { kind, title } as TestRunContext['steps'][number]
      steps.push(s)
      const handle: StepHandle = {
        id: `step${steps.length}`,
        update: () => {},
        done: (detail) => void (s.detail = detail),
        fail: (detail) => void (s.detail = detail),
      }
      return handle
    },
    requestApproval: async () => {
      throw new Error('not used')
    },
    requestDeviceAction: async () => ({ status: 'pending' }),
    chargeUsage: () => {},
    notify: async () => {},
    now: () => NOW,
    tools: () => [...toolNames.map(stub), ...(ctx.incognito ? [] : (harness.tools?.(ctx) ?? []))],
    runAgent: async () => {
      throw new Error('not used')
    },
    events,
    steps,
  }
  return ctx
}

export interface TestRouteContext extends RouteContext {
  models: FakeModels
  timerMap: Map<string, number>
}

export function fakeRouteContext(opts: { db?: Db; kv?: (ns: string) => Kv; models?: FakeModels; settings?: Partial<BrainSettings> } = {}): TestRouteContext {
  const timerMap = new Map<string, number>()
  const timers: Timers = {
    set: (k, at) => void timerMap.set(k, at),
    clear: (k) => void timerMap.delete(k),
    list: (prefix) => [...timerMap.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, at]) => ({ key, at })),
  }
  let settings = testSettings(opts.settings)
  return {
    env: {} as RouteContext['env'],
    db: opts.db ?? fakeDb(),
    kv: opts.kv ?? fakeKv(),
    files: {} as RouteContext['files'],
    models: opts.models ?? fakeModels(),
    settings: () => settings,
    updateSettings: (p) => (settings = { ...settings, ...p }),
    createRun: () => {
      throw new Error('not used')
    },
    sse: () => new Response(''),
    waitUntil: () => {},
    stopRun: () => false,
    finishRun: () => {},
    timers,
    now: () => NOW,
    timerMap,
  }
}

export function msg(role: 'user' | 'assistant', text: string, extra: Partial<Message> = {}): Message {
  return { id: `${role}-${Math.random().toString(36).slice(2, 8)}`, conversationId: 'conv1', role, text, status: 'complete', createdAt: NOW.getTime(), ...extra }
}

export function systemText(messages: ChatMessage[]): string {
  return messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n\n')
}
