/**
 * PocketMind cloud backup relay (Vercel Function, Node.js runtime).
 *
 * Stores opaque, client-encrypted objects in the project's private Blob store under `sync/<id>/<name>`.
 * It never sees plaintext or the recovery code: a client proves ownership of an id with a write key whose
 * SHA-256 is kept in a private `registry.json`. Same-origin only (no CORS headers). Bodies and keys are
 * never logged.
 *
 *   POST   ?op=register&id=   claim an id (max 3)            Authorization: Bearer <writeKey>
 *   PUT    ?id=&name=         upload one object (≤ 4 MB)     Authorization: Bearer <writeKey>
 *   GET    ?id=&name=         download it (If-None-Match ok) Authorization: Bearer <writeKey>
 *   DELETE ?id=               delete the namespace + claim   Authorization: Bearer <writeKey>
 */
import { BlobStoreSuspendedError, BlobServiceRateLimited, del, get, list, put } from '@vercel/blob'

const MAX_BODY_BYTES = 4 * 1024 * 1024
/** Single-owner app: once the owner's backup is registered nobody else can claim a slot (and burn the write quota).
 *  Raise via SYNC_MAX_IDS if ever needed; to recover a lost code, delete `registry.json` from the Blob store. */
const maxIds = (): number => Math.max(1, Number(process.env.SYNC_MAX_IDS) || 1)
const REGISTRY_PATH = 'registry.json'
const REGISTRY_TTL_MS = 60_000
const ENVELOPE_VERSION = 1
const MIN_ENVELOPE_BYTES = 1 + 12 + 16

const ID_RE = /^[0-9a-f]{32}$/
const KEY_RE = /^[0-9a-f]{64}$/
const NAME_RE = /^(?:snapshot\.(?:[0-9]|1[0-5])|att\/[A-Za-z0-9_-]{1,64})$/

interface Registry {
  v: 1
  ids: Record<string, { h: string; at: number }>
}

interface RegistryRead {
  registry: Registry
  etag?: string
  at: number
}

let cached: RegistryRead | undefined
let lastWrite: RegistryRead | undefined
/** cached Blob reads can lag an overwrite by up to a minute */
const CDN_SETTLE_MS = 90_000

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
  }
}

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  })
}

async function sha256Hex(s: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

function constantTimeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}

function isRegistry(v: unknown): v is Registry {
  if (typeof v !== 'object' || v === null) return false
  const ids = (v as { ids?: unknown }).ids
  return typeof ids === 'object' && ids !== null && !Array.isArray(ids)
}

async function streamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text()
}

/**
 * 'memory': this instance's copy if younger than a minute, else 'cdn'. 'cdn': the cached copy (cache hits
 * cost no Blob operation, so unauthenticated traffic can't burn the budget; overwrites show up within
 * ~60 s). 'origin': the latest version, only for read-modify-write.
 */
async function readRegistry(source: 'memory' | 'cdn' | 'origin'): Promise<RegistryRead> {
  if (source === 'memory' && cached && Date.now() - cached.at < REGISTRY_TTL_MS) return cached
  const result = await get(REGISTRY_PATH, { access: 'private', useCache: source !== 'origin' })
  let registry: Registry = { v: 1, ids: {} }
  let etag: string | undefined
  if (result?.statusCode === 200) {
    etag = result.blob.etag
    const parsed: unknown = JSON.parse(await streamText(result.stream))
    if (!isRegistry(parsed)) throw new HttpError(500, 'registry')
    registry = { v: 1, ids: parsed.ids }
  }
  // Right after this instance wrote the registry, a different cached copy is the stale one.
  if (source !== 'origin' && lastWrite && Date.now() - lastWrite.at < CDN_SETTLE_MS && etag !== lastWrite.etag) {
    cached = { ...lastWrite, at: Date.now() }
    return cached
  }
  cached = { registry, etag, at: Date.now() }
  return cached
}

async function writeRegistry(registry: Registry, etag: string | undefined): Promise<void> {
  const result = await put(REGISTRY_PATH, JSON.stringify(registry), {
    access: 'private',
    addRandomSuffix: false,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
    // optimistic concurrency: create only if absent, otherwise replace only the version we read
    ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
  })
  cached = { registry, etag: result.etag, at: Date.now() }
  lastWrite = cached
}

/** Read-modify-write with one retry when another request changed the registry in between. */
async function updateRegistry(change: (r: Registry) => Registry | Response): Promise<Response | undefined> {
  for (let attempt = 0; ; attempt++) {
    const { registry, etag } = await readRegistry('origin')
    const next = change(registry)
    if (next instanceof Response) return next
    try {
      await writeRegistry(next, etag)
      return undefined
    } catch (e) {
      cached = undefined
      if (attempt >= 1 || e instanceof BlobStoreSuspendedError) throw e
    }
  }
}

function bearer(request: Request): string | undefined {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization') ?? '')
  return m && KEY_RE.test(m[1]!) ? m[1] : undefined
}

async function lookup(id: string, hash: string): Promise<{ entry?: Registry['ids'][string]; count: number }> {
  const fromMemory = !!cached && Date.now() - cached.at < REGISTRY_TTL_MS
  let read = await readRegistry('memory')
  let entry = read.registry.ids[id]
  // a claim made on another instance may not be in this instance's copy yet
  if (fromMemory && (!entry || !constantTimeEqual(entry.h, hash))) {
    read = await readRegistry('cdn')
    entry = read.registry.ids[id]
  }
  return { entry, count: Object.keys(read.registry.ids).length }
}

async function authorize(id: string, key: string): Promise<void> {
  const hash = await sha256Hex(key)
  const { entry } = await lookup(id, hash)
  if (!entry) throw new HttpError(404, 'unknown_id')
  if (!constantTimeEqual(entry.h, hash)) throw new HttpError(403, 'forbidden')
}

async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, 'too_large')
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined)
      throw new HttpError(413, 'too_large')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

async function register(id: string, key: string): Promise<Response> {
  const hash = await sha256Hex(key)
  // Answer repeats and a full registry from the cached copy; only a real new claim reads the origin.
  const { entry: known, count } = await lookup(id, hash)
  if (known) return constantTimeEqual(known.h, hash) ? json(200, { ok: true }) : json(403, { error: 'forbidden' })
  if (count >= maxIds()) return json(403, { error: 'registry_full' })
  let created = false
  const early = await updateRegistry((registry) => {
    const entry = registry.ids[id]
    if (entry) return constantTimeEqual(entry.h, hash) ? json(200, { ok: true }) : json(403, { error: 'forbidden' })
    if (Object.keys(registry.ids).length >= maxIds()) return json(403, { error: 'registry_full' })
    created = true
    return { v: 1, ids: { ...registry.ids, [id]: { h: hash, at: Date.now() } } }
  })
  return early ?? json(created ? 201 : 200, { ok: true })
}

async function upload(request: Request, id: string, name: string): Promise<Response> {
  const body = await readBody(request)
  if (body.length < MIN_ENVELOPE_BYTES || body[0] !== ENVELOPE_VERSION) return json(400, { error: 'bad_body' })
  // readBody allocates exactly `total` bytes, so the backing buffer is the body
  const result = await put(`sync/${id}/${name}`, body.buffer, {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/octet-stream',
  })
  return json(200, { ok: true, etag: result.etag, size: body.length })
}

async function download(request: Request, id: string, name: string): Promise<Response> {
  const ifNoneMatch = request.headers.get('if-none-match') ?? undefined
  // Snapshot slots are overwritten in place, so they must bypass the CDN cache; attachments never change.
  const result = await get(`sync/${id}/${name}`, { access: 'private', useCache: !name.startsWith('snapshot.'), ifNoneMatch })
  if (!result) return json(404, { error: 'not_found' })
  const headers: Record<string, string> = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ETag: result.blob.etag }
  if (result.statusCode === 304) return new Response(null, { status: 304, headers })
  return new Response(result.stream, {
    status: 200,
    headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': String(result.blob.size) },
  })
}

async function removeNamespace(id: string): Promise<Response> {
  let cursor: string | undefined
  do {
    const page = await list({ prefix: `sync/${id}/`, cursor, limit: 1000 })
    if (page.blobs.length) await del(page.blobs.map((b) => b.url))
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
  await updateRegistry((registry) => {
    const { [id]: _gone, ...rest } = registry.ids
    return { v: 1, ids: rest }
  })
  return json(200, { ok: true })
}

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const id = url.searchParams.get('id') ?? ''
  if (!ID_RE.test(id)) return json(400, { error: 'bad_id' })
  const key = bearer(request)
  if (!key) return json(401, { error: 'unauthorized' })

  switch (request.method) {
    case 'POST':
      if (url.searchParams.get('op') !== 'register') return json(400, { error: 'bad_op' })
      return register(id, key)
    case 'PUT':
    case 'GET': {
      const name = url.searchParams.get('name') ?? ''
      if (!NAME_RE.test(name)) return json(400, { error: 'bad_name' })
      await authorize(id, key)
      return request.method === 'PUT' ? upload(request, id, name) : download(request, id, name)
    }
    case 'DELETE':
      await authorize(id, key)
      return removeNamespace(id)
    default:
      return json(405, { error: 'method' }, { Allow: 'GET, PUT, POST, DELETE' })
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      return await handle(request)
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.code })
      if (e instanceof BlobStoreSuspendedError) return json(503, { error: 'suspended' })
      if (e instanceof BlobServiceRateLimited) return json(429, { error: 'rate_limited' })
      console.error('sync: request failed', e instanceof Error ? e.name : 'unknown')
      return json(502, { error: 'storage' })
    }
  },
}
