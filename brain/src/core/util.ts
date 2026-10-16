/** Small helpers shared by core files. No module state. */
import type { ErrorCode } from '../../../shared/protocol'
import { BrainError } from '../contracts'

export const VERSION = '2.0.0-dev'

export type Json = Record<string, unknown>

export function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** JSON column → value; tolerates NULL and bad JSON. */
export function fromJson<T>(v: unknown): T | undefined {
  if (typeof v !== 'string' || v === '') return undefined
  return parseJson(v) as T | undefined
}

/** value → JSON column; undefined/empty arrays become NULL so rows stay small. */
export function toJson(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (Array.isArray(v) && v.length === 0) return null
  return JSON.stringify(v)
}

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  not_found: 404,
  bad_request: 400,
  rate_limited: 429,
  budget_exceeded: 402,
  provider_error: 502,
  model_unavailable: 503,
  context_too_long: 413,
  tool_error: 500,
  cancelled: 499,
  internal: 500,
}

export function statusFor(code: ErrorCode): number {
  return STATUS[code] ?? 500
}

export function badRequest(message: string): BrainError {
  return new BrainError('bad_request', message, false, 400)
}

export function notFound(what: string): BrainError {
  return new BrainError('not_found', `${what} not found`, false, 404)
}

/** Any thrown value → BrainError (unknown errors become 'internal' with a generic message). */
export function toBrainError(err: unknown): BrainError {
  if (err instanceof BrainError) return err
  if (isAbortError(err)) return new BrainError('cancelled', 'Stopped', false, 499)
  const message = err instanceof Error ? err.message : String(err)
  return new BrainError('internal', message.slice(0, 300) || 'Something went wrong', false, 500)
}

export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError'
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const h = new Headers(headers)
  h.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(JSON.stringify(data), { status, headers: h })
}

export function errorResponse(err: unknown): Response {
  const e = toBrainError(err)
  const status = e.status && e.status >= 400 ? e.status : statusFor(e.code)
  return json({ error: { code: e.code, message: e.message } }, status)
}

export async function readJson<T = Json>(req: Request): Promise<T> {
  let text: string
  try {
    text = await req.text()
  } catch {
    throw badRequest('Could not read the request body')
  }
  if (!text.trim()) return {} as T
  const parsed = parseJson(text)
  if (parsed === undefined) throw badRequest('The request body is not valid JSON')
  return parsed as T
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** "data:image/png;base64,..." → bytes + mime; undefined when it isn't a data URL. */
export function parseDataUrl(url: string): { mime: string; bytes: Uint8Array } | undefined {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url)
  if (!m) return undefined
  const mime = m[1] || 'application/octet-stream'
  const data = m[3] ?? ''
  try {
    return { mime, bytes: m[2] ? base64ToBytes(data) : new TextEncoder().encode(decodeURIComponent(data)) }
  } catch {
    return undefined
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** "YYYY-MM-DD" of `at` in the given IANA timezone (falls back to UTC on a bad zone). */
export function localDay(at: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
  } catch {
    return new Date(at).toISOString().slice(0, 10)
  }
}

/** Rough token estimate (≈4 chars per token) — good enough for compaction thresholds. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 20)}\n…[truncated ${text.length - max + 20} chars]`
}

export function roundUsd(n: number): number {
  return Math.round(n * 1e6) / 1e6
}
