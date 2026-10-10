import type { Bytes } from './crypto'

const ENDPOINT = '/api/sync'

export type SyncErrorCode =
  | 'offline'
  | 'not_found'
  | 'unknown_id'
  | 'forbidden'
  | 'registry_full'
  | 'too_large'
  | 'suspended'
  | 'rate_limited'
  | 'server'

export class SyncHttpError extends Error {
  constructor(
    readonly code: SyncErrorCode,
    readonly status = 0,
  ) {
    super(code)
    this.name = 'SyncHttpError'
  }
}

export interface Credentials {
  syncId: string
  writeKey: string
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
let fetcher: FetchLike = (input, init) => fetch(input, init)

/** Tests swap the transport. */
export function setSyncFetch(f: FetchLike | undefined): void {
  fetcher = f ?? ((input, init) => fetch(input, init))
}

function url(params: Record<string, string>): string {
  return `${ENDPOINT}?${new URLSearchParams(params).toString()}`
}

async function call(target: string, init: RequestInit, creds: Credentials): Promise<Response> {
  let res: Response
  try {
    res = await fetcher(target, {
      ...init,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${creds.writeKey}`, ...(init.headers as Record<string, string> | undefined) },
    })
  } catch {
    throw new SyncHttpError('offline')
  }
  if (res.ok || res.status === 304) return res
  let code: SyncErrorCode = 'server'
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error === 'unknown_id' || body.error === 'registry_full' || body.error === 'suspended' || body.error === 'not_found') code = body.error
  } catch {
    // non-JSON error page
  }
  if (code === 'server') {
    if (res.status === 403 || res.status === 401) code = 'forbidden'
    else if (res.status === 404) code = 'not_found'
    else if (res.status === 413) code = 'too_large'
    else if (res.status === 429) code = 'rate_limited'
  }
  throw new SyncHttpError(code, res.status)
}

export async function registerId(creds: Credentials): Promise<void> {
  await call(url({ op: 'register', id: creds.syncId }), { method: 'POST' }, creds)
}

/** Returns the stored object's ETag. */
export async function putObject(creds: Credentials, name: string, body: Bytes): Promise<string | undefined> {
  const res = await call(
    url({ id: creds.syncId, name }),
    { method: 'PUT', body, headers: { 'Content-Type': 'application/octet-stream' } },
    creds,
  )
  try {
    return ((await res.json()) as { etag?: string }).etag
  } catch {
    return undefined
  }
}

export type GetResult = { status: 'ok'; bytes: Bytes; etag?: string } | { status: 'missing' } | { status: 'unchanged' }

/** `ifNoneMatch` turns an unchanged object into a body-less 304. */
export async function getObject(creds: Credentials, name: string, ifNoneMatch?: string): Promise<GetResult> {
  try {
    const res = await call(url({ id: creds.syncId, name }), { method: 'GET', headers: ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {} }, creds)
    if (res.status === 304) return { status: 'unchanged' }
    return { status: 'ok', bytes: new Uint8Array(await res.arrayBuffer()), etag: res.headers.get('etag') ?? undefined }
  } catch (e) {
    if (e instanceof SyncHttpError && e.code === 'not_found') return { status: 'missing' }
    throw e
  }
}

export async function deleteNamespace(creds: Credentials): Promise<void> {
  await call(url({ id: creds.syncId }), { method: 'DELETE' }, creds)
}
