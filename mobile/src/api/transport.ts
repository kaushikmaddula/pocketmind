/**
 * The wire between the app and a Brain. Two implementations:
 * - HttpTransport: the real Cloudflare Brain over HTTPS (JSON + Server-Sent Events via expo/fetch).
 * - MockTransport (api/mock): an in-memory Brain for development and tests (URL `mock://`).
 * BrainClient (api/client.ts) sits on top and gives every route a typed method.
 */
import type { Attachment, BrainEvent } from '@shared/protocol'
import { BrainError, toBrainError } from './errors'
import { createSseParser } from './sse'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type Query = Record<string, string | number | boolean | undefined>

export interface RequestOptions {
  body?: unknown
  query?: Query
  signal?: AbortSignal
}

/** One event from a chat/task stream; `seq` comes from the SSE `id:` line and is used to resume. */
export interface StreamEvent {
  seq: number
  event: BrainEvent
}

/** A local file to upload (camera/photo/document picker result, already resized for images). */
export interface UploadFile {
  uri: string
  name: string
  mime: string
  size: number
  width?: number
  height?: number
}

/** What expo-image / WebView / downloads need to load a Brain file (auth header included). */
export interface FileSource {
  uri: string
  headers?: Record<string, string>
}

export interface Transport {
  readonly kind: 'http' | 'mock'
  /** human label for Settings: host name or "Demo Brain" */
  readonly label: string
  request<T>(method: Method, path: string, options?: RequestOptions): Promise<T>
  stream(method: Method, path: string, options?: RequestOptions): AsyncIterable<StreamEvent>
  upload(file: UploadFile): Promise<Attachment>
  /** resolve a relative Brain URL (`/v1/attachments/:id`) to something loadable */
  fileSource(url: string): FileSource
  /** URL to open in the browser to start a connector's OAuth flow; null = already connected (mock) */
  oauthStartUrl(connectorId: string, returnUrl: string): Promise<string | null>
}

export function buildQuery(query?: Query): string {
  if (!query) return ''
  const parts = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  return parts.length ? `?${parts.join('&')}` : ''
}

/** Normalises what the owner typed: adds https://, drops trailing slashes and a trailing /v1. */
export function normaliseBaseUrl(input: string): string {
  let url = input.trim()
  if (!url) return url
  if (url === 'mock://' || url.startsWith('mock:')) return 'mock://'
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  url = url.replace(/\/+$/, '').replace(/\/v1$/i, '')
  return url
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: unknown; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  url: string
  headers: { get(name: string): string | null }
  text(): Promise<string>
  json(): Promise<unknown>
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel?(): Promise<void> } } | null
}>

async function errorFrom(res: { status: number; text(): Promise<string> }): Promise<BrainError> {
  let code: BrainError['code'] = res.status === 401 ? 'unauthorized' : res.status === 404 ? 'not_found' : res.status === 429 ? 'rate_limited' : 'internal'
  let message = `Request failed (${res.status})`
  try {
    const body = JSON.parse(await res.text()) as { error?: { code?: BrainError['code']; message?: string } }
    if (body.error?.code) code = body.error.code
    if (body.error?.message) message = body.error.message
  } catch {
    // non-JSON error body: keep the status-based code
  }
  return new BrainError(code, message, res.status)
}

export class HttpTransport implements Transport {
  readonly kind = 'http' as const
  readonly label: string
  private readonly fetchImpl: FetchLike
  private readonly readFile: (uri: string) => Promise<Uint8Array>

  constructor(
    readonly baseUrl: string,
    private readonly token: string,
    deps?: { fetch?: FetchLike; readFile?: (uri: string) => Promise<Uint8Array> },
  ) {
    this.label = baseUrl.replace(/^https?:\/\//, '')
    // lazy so tests can inject a fetch without loading the native module
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    this.fetchImpl = deps?.fetch ?? (require('expo/fetch').fetch as FetchLike)
    this.readFile =
      deps?.readFile ??
      (async (uri) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { File } = require('expo-file-system') as typeof import('expo-file-system')
        return new File(uri).bytes()
      })
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return { Authorization: `Bearer ${this.token}`, ...extra }
  }

  private url(path: string, query?: Query): string {
    return `${this.baseUrl}/v1${path}${buildQuery(query)}`
  }

  async request<T>(method: Method, path: string, options: RequestOptions = {}): Promise<T> {
    let res
    try {
      res = await this.fetchImpl(this.url(path, options.query), {
        method,
        headers: this.headers(options.body !== undefined ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' }),
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: options.signal,
      })
    } catch (err) {
      throw toBrainError(err)
    }
    if (!res.ok) throw await errorFrom(res)
    const text = await res.text()
    return (text ? JSON.parse(text) : {}) as T
  }

  async *stream(method: Method, path: string, options: RequestOptions = {}): AsyncIterable<StreamEvent> {
    let res
    try {
      res = await this.fetchImpl(this.url(path, options.query), {
        method,
        headers: this.headers({
          Accept: 'text/event-stream',
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        }),
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: options.signal,
      })
    } catch (err) {
      throw toBrainError(err)
    }
    if (!res.ok) throw await errorFrom(res)
    if (!res.body) throw new BrainError('internal', 'The Brain sent an empty stream')

    const queue: StreamEvent[] = []
    let lastSeq = 0
    const parser = createSseParser((m) => {
      let event: BrainEvent
      try {
        event = JSON.parse(m.data) as BrainEvent
      } catch {
        return // a malformed line shouldn't kill the whole answer
      }
      const seq = m.id !== undefined && /^\d+$/.test(m.id) ? Number(m.id) : lastSeq
      lastSeq = seq
      queue.push({ seq, event })
    })
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) parser.push(decoder.decode(value, { stream: true }))
        while (queue.length) yield queue.shift()!
      }
      parser.push(decoder.decode())
      parser.flush()
      while (queue.length) yield queue.shift()!
    } catch (err) {
      throw toBrainError(err)
    } finally {
      reader.cancel?.().catch(() => {})
    }
  }

  async upload(file: UploadFile): Promise<Attachment> {
    const bytes = await this.readFile(file.uri)
    let res
    try {
      res = await this.fetchImpl(this.url('/attachments'), {
        method: 'POST',
        headers: this.headers({ 'Content-Type': file.mime, 'X-Filename': encodeURIComponent(file.name), Accept: 'application/json' }),
        body: bytes,
      })
    } catch (err) {
      throw toBrainError(err)
    }
    if (!res.ok) throw await errorFrom(res)
    return (await res.json()) as Attachment
  }

  fileSource(url: string): FileSource {
    if (/^(https?:|file:|data:)/i.test(url)) return { uri: url }
    const path = url.startsWith('/v1/') ? url : `/v1${url.startsWith('/') ? '' : '/'}${url}`
    return { uri: `${this.baseUrl}${path}`, headers: this.headers() }
  }

  /**
   * The start route answers 302 to the provider. Browsers can't send our bearer header, so we fetch it
   * ourselves (fetch follows the redirect) and hand the final provider URL to the auth browser.
   * A Brain may instead answer JSON `{ url }` when asked for JSON.
   */
  async oauthStartUrl(connectorId: string, returnUrl: string): Promise<string | null> {
    const res = await this.fetchImpl(this.url(`/connectors/${connectorId}/oauth/start`, { return: returnUrl }), {
      method: 'GET',
      headers: this.headers({ Accept: 'application/json' }),
    }).catch((err: unknown) => {
      throw toBrainError(err)
    })
    if (!res.ok) throw await errorFrom(res)
    const type = res.headers.get('content-type') ?? ''
    if (type.includes('application/json')) {
      const body = (await res.json()) as { url?: string }
      if (body.url) return body.url
    }
    return res.url
  }
}
