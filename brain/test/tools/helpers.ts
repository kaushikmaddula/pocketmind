/** Test fakes for the tools module: a real SQLite Db (node:sqlite, FTS5 on), in-memory Files, a scriptable ModelClient. */
/**
 * Node built-ins are loaded untyped on purpose: a typed `import 'node:…'` pulls @types/node globals into the one
 * tsconfig program, and Node's setTimeout overloads then break core's Workers-typed code.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const nodeImport = (name: string): Promise<any> => import(/* @vite-ignore */ `node:${name}`)

interface SqliteStatement {
  all(...p: unknown[]): unknown[]
  get(...p: unknown[]): unknown
  run(...p: unknown[]): { changes: number | bigint }
}
interface DatabaseSync {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
}
const { DatabaseSync } = (await nodeImport('sqlite')) as { DatabaseSync: new (path: string) => DatabaseSync }
import type { BrainSettings } from '../../../shared/protocol'
import type { Db, Files, Kv, ModelClient, ModelRequest, ModelResult, RouteContext, RunContext, SqlValue } from '../../src/contracts'
import { tools } from '../../src/tools'

export function sqliteDb(): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:')
  const norm = (params: SqlValue[]) => params.map((p) => (p instanceof ArrayBuffer ? new Uint8Array(p) : p)) as never[]
  const fix = <T>(row: unknown): T => {
    if (!row || typeof row !== 'object') return row as T
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) out[k] = v instanceof Uint8Array ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v
    return out as T
  }
  const db: Db & { raw: DatabaseSync } = {
    raw,
    all: <T>(sql: string, ...params: SqlValue[]) => raw.prepare(sql).all(...norm(params)).map((r) => fix<T>(r)),
    one: <T>(sql: string, ...params: SqlValue[]) => {
      const r = raw.prepare(sql).get(...norm(params))
      return r === undefined ? undefined : fix<T>(r)
    },
    run: (sql: string, ...params: SqlValue[]) => ({ rowsWritten: Number(raw.prepare(sql).run(...norm(params)).changes) }),
    tx: <T>(fn: () => T): T => {
      raw.exec('BEGIN')
      try {
        const r = fn()
        raw.exec('COMMIT')
        return r
      } catch (e) {
        raw.exec('ROLLBACK')
        throw e
      }
    },
  }
  return db
}

export function migratedDb() {
  const db = sqliteDb()
  for (const m of tools.migrations) db.raw.exec(m)
  return db
}

export function memoryFiles(): Files & { store: Map<string, { bytes: Uint8Array; mime: string; name: string }> } {
  const store = new Map<string, { bytes: Uint8Array; mime: string; name: string }>()
  let n = 0
  return {
    store,
    async put(data, meta) {
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await new Response(data).arrayBuffer())
      const id = `file${++n}`
      store.set(id, { bytes, ...meta })
      return { id, size: bytes.byteLength }
    },
    async get(id) {
      const f = store.get(id)
      return f ? { body: new Response(f.bytes).body as ReadableStream, mime: f.mime, name: f.name, size: f.bytes.byteLength } : undefined
    },
    async getBytes(id) {
      const f = store.get(id)
      return f ? (f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer) : undefined
    },
    async delete(id) {
      store.delete(id)
    },
  }
}

/** Bag-of-words hashing embedding: texts sharing words get high cosine — enough to test ranking logic. */
export function fakeEmbed(text: string, dims = 128): Float32Array {
  const v = new Float32Array(dims)
  for (const w of text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((x) => x.length > 2)) {
    let h = 2166136261
    for (const ch of w.slice(0, 6)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
    const i = Math.abs(h) % dims
    v[i] = (v[i] ?? 0) + 1
  }
  v[0] = (v[0] ?? 0) + 0.01
  return v
}

export interface FakeModels extends ModelClient {
  calls: ModelRequest[]
}

export function fakeModels(reply: (req: ModelRequest) => string | Partial<ModelResult> = () => 'ok'): FakeModels {
  const calls: ModelRequest[] = []
  const complete = async (req: ModelRequest): Promise<ModelResult> => {
    calls.push(req)
    const r = reply(req)
    const base: ModelResult = { text: '', toolCalls: [], citations: [], images: [], usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 }, model: req.model, finishReason: 'stop' }
    return typeof r === 'string' ? { ...base, text: r } : { ...base, ...r }
  }
  return {
    calls,
    complete,
    async *stream(req) {
      const r = await complete(req)
      yield { type: 'text', delta: r.text }
    },
    async json<T>(req: ModelRequest): Promise<T> {
      return JSON.parse((await complete(req)).text) as T
    },
    async embed(texts) {
      return texts.map((t) => fakeEmbed(t))
    },
    async catalog() {
      return []
    },
    async getModel(id) {
      return id.includes('vision') || id.includes('gemini')
        ? { id, name: id, provider: 'x', contextLength: 1e6, inputModalities: ['text', 'image'], outputModalities: ['text'], pricing: { input: 0, output: 0 }, supportsTools: true, supportsReasoning: false }
        : undefined
    },
  }
}

export const defaultSettings: BrainSettings = {
  timezone: 'Asia/Kolkata',
  ownerName: 'Kaushik',
  locale: 'en-IN',
  currency: 'INR',
  memoryEnabled: true,
  autoLearn: true,
  defaultEffort: 'auto',
  webSearchDefault: 'auto',
  routing: { chat: 'x', quick: 'x', coding: 'x', research: 'x', writing: 'x', analysis: 'x', vision: 'x', image: '', math: 'x', planning: 'x' },
  helperModel: 'google/gemini-2.5-flash-lite',
  criticModel: 'x',
  budget: { dailyUsd: 5, monthlyUsd: 50, perTaskUsd: 1 },
  briefing: { enabled: false, time: '07:30', sections: [] },
  autoApproveTools: [],
}

function memKv(): Kv {
  const m = new Map<string, unknown>()
  return { get: <T>(k: string) => m.get(k) as T | undefined, put: (k, v) => void m.set(k, v), delete: (k) => void m.delete(k) }
}

export interface FakeCtx extends RunContext {
  charges: { feature: string; model: string; costUsd: number }[]
  pending: Promise<unknown>[]
  timerMap: Map<string, number>
  files: ReturnType<typeof memoryFiles>
  models: FakeModels
}

export function fakeCtx(over: Partial<RunContext> & { models?: FakeModels; db?: Db } = {}): FakeCtx {
  const charges: FakeCtx['charges'] = []
  const pending: Promise<unknown>[] = []
  const timerMap = new Map<string, number>()
  const ctx = {
    env: { EXA_API_KEY: 'test-exa-key', OPENROUTER_API_KEY: 'test-key', OWNER_TOKEN: 't', AI: { run: async () => ({ text: 'transcribed audio' }) } as unknown as Ai, BRAIN: {} as DurableObjectNamespace },
    db: migratedDb(),
    kv: () => memKv(),
    files: memoryFiles(),
    models: fakeModels(),
    settings: () => defaultSettings,
    runId: 'run1',
    conversationId: 'conv1',
    signal: new AbortController().signal,
    incognito: false,
    emit: () => undefined,
    step: () => ({ id: 's', update: () => undefined, done: () => undefined, fail: () => undefined }),
    requestApproval: async () => {
      throw new Error('no approvals in tests')
    },
    requestDeviceAction: async () => ({ status: 'pending' as const }),
    chargeUsage: (feature: string, model: string, usage: { costUsd: number }) => void charges.push({ feature, model, costUsd: usage.costUsd }),
    notify: async () => undefined,
    now: () => new Date('2026-10-16T12:00:00Z'),
    tools: () => [],
    runAgent: async () => {
      throw new Error('no agents in tests')
    },
    charges,
    pending,
    timerMap,
    ...over,
  }
  return ctx as unknown as FakeCtx
}

/** RouteContext over the same fakes; waitUntil promises are collected so tests can await background work. */
export function routeCtx(ctx: FakeCtx): RouteContext & { flush(): Promise<void> } {
  return {
    env: ctx.env,
    chargeUsage: ctx.chargeUsage,
    db: ctx.db,
    kv: ctx.kv,
    files: ctx.files,
    models: ctx.models,
    settings: ctx.settings,
    updateSettings: () => defaultSettings,
    createRun: () => ctx,
    sse: () => new Response(''),
    waitUntil: (p) => void ctx.pending.push(p),
    stopRun: () => false,
    finishRun: () => undefined,
    timers: {
      set: (k, at) => void ctx.timerMap.set(k, at),
      clear: (k) => void ctx.timerMap.delete(k),
      list: (prefix) => [...ctx.timerMap].filter(([k]) => k.startsWith(prefix)).map(([key, at]) => ({ key, at })),
    },
    now: ctx.now,
    async flush() {
      while (ctx.pending.length) await Promise.all(ctx.pending.splice(0))
    },
  }
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>

/** fetch stub routing by URL substring; unmatched URLs fail loudly. */
export function fakeFetch(routes: [string | RegExp, Handler][]): typeof fetch & { calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = []
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, init })
    for (const [match, handler] of routes) {
      if (typeof match === 'string' ? url.includes(match) : match.test(url)) return handler(url, init)
    }
    throw new Error(`fakeFetch: unexpected ${url}`)
  }) as typeof fetch & { calls: typeof calls }
  f.calls = calls
  return f
}

/** DoH answers for the SSRF rebinding check: everything resolves to a public IP unless listed. */
export function dohRoute(privateHosts: Record<string, string> = {}): [string, Handler] {
  return [
    'cloudflare-dns.com/dns-query',
    (url) => {
      const name = new URL(url).searchParams.get('name') ?? ''
      const type = new URL(url).searchParams.get('type')
      const ip = privateHosts[name]
      if (type === 'AAAA') return Response.json({ Answer: [] })
      return Response.json({ Answer: [{ type: 1, data: ip ?? '93.184.216.34' }] })
    },
  ]
}

/** A small but valid single-page-per-text PDF (pdf.js parses it; xref offsets computed). */
export function makePdf(pages: string[]): Uint8Array {
  const objs: string[] = []
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  objs.push('<< /Type /Catalog /Pages 2 0 R >>')
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((text, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`)
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

/** Minimal zip writer (stored entries) for Office fixtures. */
export function makeZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc32 = (b: Uint8Array) => {
    let c = 0xffffffff
    for (const x of b) c = (crcTable[(c ^ x) & 0xff] as number) ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  for (const [name, content] of Object.entries(files)) {
    const nameB = enc.encode(name)
    const data = enc.encode(content)
    const crc = crc32(data)
    const local = new Uint8Array(30 + nameB.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(8, 0, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameB.length, true)
    local.set(nameB, 30)
    const cen = new Uint8Array(46 + nameB.length)
    const cv = new DataView(cen.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(10, 0, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameB.length, true)
    cv.setUint32(42, offset, true)
    cen.set(nameB, 46)
    chunks.push(local, data)
    central.push(cen)
    offset += local.length + data.length
  }
  const cenSize = central.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, central.length, true)
  ev.setUint16(10, central.length, true)
  ev.setUint32(12, cenSize, true)
  ev.setUint32(16, offset, true)
  const all = [...chunks, ...central, end]
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0))
  let p = 0
  for (const c of all) {
    out.set(c, p)
    p += c.length
  }
  return out
}
