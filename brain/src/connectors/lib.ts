/** Shared plumbing for connectors: provider HTTP calls with readable errors, approval gating, arg readers. */
import type { ApprovalRequest, RunContext, Tool, ToolResult } from '../contracts'
import { BrainError } from '../contracts'

export class ProviderError extends BrainError {
  constructor(
    readonly provider: string,
    readonly httpStatus: number,
    message: string,
  ) {
    super('tool_error', `${provider}: ${message}`, httpStatus === 429 || httpStatus >= 500, httpStatus === 401 || httpStatus === 403 ? 400 : 502)
  }
}

export interface ApiInit extends Omit<RequestInit, 'body'> {
  body?: unknown
  /** default 20 s */
  timeoutMs?: number
  /** passes through RequestInit.body untouched (form data, raw strings) */
  rawBody?: BodyInit
}

/** Pulls the most useful message out of the many provider error shapes. */
function errorText(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    const e = b.error
    if (typeof e === 'string') return typeof b.error_description === 'string' ? `${e}: ${b.error_description}` : e
    if (e && typeof e === 'object') {
      const m = (e as Record<string, unknown>).message
      if (typeof m === 'string') return m
    }
    if (typeof b.message === 'string') return b.message
    if (typeof b.description === 'string') return b.description
  }
  return fallback
}

export async function apiFetch(provider: string, url: string, init: ApiInit = {}, signal?: AbortSignal): Promise<Response> {
  const { timeoutMs = 20_000, body, rawBody, ...rest } = init
  const headers = new Headers(rest.headers)
  if (!headers.has('accept')) headers.set('accept', 'application/json')
  if (!headers.has('user-agent')) headers.set('user-agent', 'PocketMind-Brain/2')
  let payload: BodyInit | undefined = rawBody
  if (body !== undefined && rawBody === undefined) {
    payload = JSON.stringify(body)
    if (!headers.has('content-type')) headers.set('content-type', 'application/json')
  }
  const timeout = AbortSignal.timeout(timeoutMs)
  const res = await fetch(url, { ...rest, headers, body: payload, signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  if (res.ok) return res
  const text = await res.text().catch(() => '')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = undefined
  }
  const hint = res.status === 401 ? ' (token invalid or expired — reconnect it)' : res.status === 403 ? ' (token lacks permission)' : ''
  throw new ProviderError(provider, res.status, `${errorText(parsed, text.slice(0, 200) || res.statusText)} [HTTP ${res.status}]${hint}`)
}

export async function apiJson<T>(provider: string, url: string, init: ApiInit = {}, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(provider, url, init, signal)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

// ── approvals ──

export type Gate = { approved: true; edits: Record<string, string> } | { approved: false; result: ToolResult }

/**
 * Every draft/act connector tool calls this itself (it knows what a good preview looks like and which fields the
 * owner may edit). Approved edits come back so the tool sends what the owner actually approved.
 */
export async function gate(ctx: RunContext, req: ApprovalRequest): Promise<Gate> {
  const { approved, edits } = await ctx.requestApproval(req)
  if (approved) return { approved: true, edits: { ...(req.editable ?? {}), ...(edits ?? {}) } }
  return {
    approved: false,
    result: {
      content: `The owner rejected "${req.title}". Do not retry it or try another way to do the same thing; tell the owner it was not done and ask what they want instead.`,
      display: 'Rejected by you',
    },
  }
}

// ── argument readers (models send loosely typed JSON) ──

export function argStr(args: Record<string, unknown>, key: string, required = true): string {
  const v = args[key]
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (typeof v === 'number') return String(v)
  if (required) throw new BrainError('tool_error', `missing "${key}"`)
  return ''
}

export function argNum(args: Record<string, unknown>, key: string, def: number, min: number, max: number): number {
  const n = Number(args[key])
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.floor(n)))
}

export function argList(args: Record<string, unknown>, key: string): string[] {
  const v = args[key]
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim())
  if (typeof v === 'string' && v.trim()) return v.split(',').map((x) => x.trim()).filter(Boolean)
  return []
}

/** Wraps run() so provider errors reach the model as a readable tool error instead of failing the turn. */
export function safeTool(t: Tool): Tool {
  return {
    ...t,
    async run(args, ctx) {
      try {
        return await t.run(args, ctx)
      } catch (err) {
        if (ctx.signal.aborted) throw err
        const message = err instanceof Error ? err.message : String(err)
        return { content: `Error: ${message}`, isError: true, display: message }
      }
    },
  }
}

export const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n…(truncated, ${s.length - max} more characters)` : s)

export function relTime(ms: number, now: number): string {
  const d = Math.max(0, now - ms)
  const m = Math.round(d / 60_000)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}
