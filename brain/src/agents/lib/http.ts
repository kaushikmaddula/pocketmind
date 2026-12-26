/** Small HTTP helpers shared by the agents and connectors routes (protocol error shape, JSON bodies). */
import type { ApiError, ErrorCode } from '../../../../shared/protocol'
import { BrainError, type RouteContext, type RouteHandler } from '../../contracts'

export function json(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  })
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  unauthorized: 401,
  not_found: 404,
  bad_request: 400,
  rate_limited: 429,
  budget_exceeded: 402,
  cancelled: 409,
}

export function errorResponse(code: ErrorCode, message: string, status?: number): Response {
  const body: ApiError = { error: { code, message } }
  return json(body, status ?? STATUS[code] ?? 500)
}

export const badRequest = (message: string) => new BrainError('bad_request', message, false, 400)
export const notFound = (what: string) => new BrainError('not_found', `${what} not found`, false, 404)

/** Wraps a handler so thrown BrainErrors (and anything else) become protocol error JSON. */
export function handle(fn: RouteHandler): RouteHandler {
  return async (req, params, ctx) => {
    try {
      return await fn(req, params, ctx)
    } catch (err) {
      if (err instanceof BrainError) return errorResponse(err.code, err.message, err.status)
      const message = err instanceof Error ? err.message : String(err)
      console.error('agents route error', message)
      return errorResponse('internal', message, 500)
    }
  }
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  const text = await req.text()
  if (!text.trim()) return {} as T
  try {
    const value = JSON.parse(text) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
    return value as T
  } catch {
    throw badRequest('Body must be a JSON object')
  }
}

// ── field validation (tiny, so routes give clear 400s instead of SQL errors) ──

export function str(body: Record<string, unknown>, key: string, opts: { required?: boolean; max?: number } = {}): string | undefined {
  const v = body[key]
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw badRequest(`"${key}" is required`)
    return undefined
  }
  if (typeof v !== 'string') throw badRequest(`"${key}" must be a string`)
  const max = opts.max ?? 20_000
  if (v.length > max) throw badRequest(`"${key}" is too long (max ${max} characters)`)
  return v
}

export function bool(body: Record<string, unknown>, key: string): boolean | undefined {
  const v = body[key]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'boolean') throw badRequest(`"${key}" must be true or false`)
  return v
}

export function strList(body: Record<string, unknown>, key: string, max = 100): string[] | undefined {
  const v = body[key]
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw badRequest(`"${key}" must be a list of strings`)
  return (v as string[]).slice(0, max)
}

export function oneOf<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[], required = false): T | undefined {
  const v = str(body, key, { required, max: 64 })
  if (v === undefined) return undefined
  if (!allowed.includes(v as T)) throw badRequest(`"${key}" must be one of: ${allowed.join(', ')}`)
  return v as T
}

export function intParam(url: URL, key: string, def: number, min: number, max: number): number {
  const raw = url.searchParams.get(key)
  const n = raw === null ? def : Number(raw)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.floor(n)))
}

export type { RouteContext }
