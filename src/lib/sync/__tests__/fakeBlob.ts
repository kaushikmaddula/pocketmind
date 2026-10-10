/** In-memory stand-in for `@vercel/blob` (private store), shared by the API and engine tests. */
export interface StoredBlob {
  bytes: Uint8Array
  etag: string
  contentType: string
  options: Record<string, unknown>
}

export class BlobStoreSuspendedError extends Error {}
export class BlobServiceRateLimited extends Error {}

export const store = new Map<string, StoredBlob>()
/** Stale CDN copies, served instead of the store for cached reads (useCache !== false). */
export const cdn = new Map<string, StoredBlob>()
export const calls = { put: 0, get: 0, list: 0, del: 0, getOptions: [] as Record<string, unknown>[] }
/** Set to make the next put() throw (then cleared). */
export const faults: { put?: Error; putPathSuffix?: string } = {}
let etagSeq = 0

export function resetStore(): void {
  store.clear()
  cdn.clear()
  calls.put = calls.get = calls.list = calls.del = 0
  calls.getOptions = []
  faults.put = undefined
  faults.putPathSuffix = undefined
}

async function toBytes(body: unknown): Promise<Uint8Array> {
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof ArrayBuffer) return new Uint8Array(body.slice(0))
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength))
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer())
  throw new Error('unsupported body')
}

export async function put(pathname: string, body: unknown, options: Record<string, unknown>) {
  calls.put++
  if (faults.put) {
    const e = faults.put
    faults.put = undefined
    throw e
  }
  if (faults.putPathSuffix && pathname.endsWith(faults.putPathSuffix)) {
    faults.putPathSuffix = undefined
    throw new Error('connection reset')
  }
  if (options.access !== 'private') throw new Error('expected private access')
  const existing = store.get(pathname)
  if (options.ifMatch !== undefined && existing?.etag !== options.ifMatch) throw new Error('precondition failed')
  if (existing && options.ifMatch === undefined && !options.allowOverwrite) throw new Error('blob already exists')
  const etag = `"e${++etagSeq}"`
  store.set(pathname, { bytes: await toBytes(body), etag, contentType: String(options.contentType ?? ''), options })
  return { url: `https://store.private.blob.vercel-storage.com/${pathname}`, pathname, etag }
}

export async function get(pathname: string, options: Record<string, unknown>) {
  calls.get++
  calls.getOptions.push({ pathname, ...options })
  const b = (options.useCache !== false ? cdn.get(pathname) : undefined) ?? store.get(pathname)
  if (!b) return null
  const blob = { etag: b.etag, pathname, url: pathname, contentType: b.contentType, size: b.bytes.length }
  if (options.ifNoneMatch && options.ifNoneMatch === b.etag) return { statusCode: 304, stream: null, headers: new Headers(), blob }
  const bytes = b.bytes.slice()
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes)
      c.close()
    },
  })
  return { statusCode: 200, stream, headers: new Headers(), blob }
}

export async function list(options: { prefix?: string; cursor?: string; limit?: number }) {
  calls.list++
  const all = [...store.keys()].filter((k) => k.startsWith(options.prefix ?? '')).sort()
  const start = options.cursor ? Number(options.cursor) : 0
  const limit = options.limit ?? 1000
  const page = all.slice(start, start + limit)
  const hasMore = start + limit < all.length
  return {
    blobs: page.map((pathname) => ({ pathname, url: `https://store.private.blob.vercel-storage.com/${pathname}`, size: store.get(pathname)!.bytes.length })),
    hasMore,
    cursor: hasMore ? String(start + limit) : undefined,
  }
}

export async function del(urls: string | string[]) {
  calls.del++
  for (const u of Array.isArray(urls) ? urls : [urls]) store.delete(u.replace('https://store.private.blob.vercel-storage.com/', ''))
}

export const fakeBlobModule = { put, get, list, del, BlobStoreSuspendedError, BlobServiceRateLimited }
