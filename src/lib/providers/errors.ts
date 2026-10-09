import { PROVIDERS, type ProviderId } from '@/lib/types'
import { isObj, parseJson, str } from './util'

export type ProviderErrorCode =
  | 'invalid_key'
  | 'insufficient_credits'
  | 'rate_limited'
  | 'model_unavailable'
  | 'context_too_long'
  | 'content_filtered'
  | 'bad_request'
  | 'network'
  | 'aborted'
  | 'unknown'

export interface ProviderErrorExtra {
  /** how long the provider asked us to wait before retrying (Retry-After header or "try again in 20s") */
  retryAfterMs?: number
  /** the stream went quiet for longer than ChatRequest.idleTimeoutMs */
  stalled?: boolean
  /** the provider's wording points at a passing server-side failure (overloaded, server_error, ...) */
  transient?: boolean
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly provider: ProviderId
  readonly status?: number
  readonly retryAfterMs?: number
  readonly stalled?: boolean
  readonly transient?: boolean
  constructor(provider: ProviderId, code: ProviderErrorCode, message: string, status?: number, extra: ProviderErrorExtra = {}) {
    super(message)
    this.name = 'ProviderError'
    this.provider = provider
    this.code = code
    this.status = status
    if (extra.retryAfterMs !== undefined) this.retryAfterMs = extra.retryAfterMs
    if (extra.stalled) this.stalled = true
    if (extra.transient) this.transient = true
  }
}

export interface ErrorInfo {
  message?: string
  code?: string
  type?: string
  param?: string
  /** numeric code carried inside the body (OpenRouter mid-stream errors) */
  status?: number
  /** OpenRouter moderation metadata was present */
  flagged?: boolean
}

function codeStr(v: unknown): string | undefined {
  if (typeof v === 'number') return String(v)
  return str(v)
}

function upstreamMessage(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    const parsed = parseJson(raw)
    if (parsed !== undefined && typeof parsed !== 'string') return parseErrorBody(parsed).message
    return raw.trim().startsWith('<') ? undefined : raw
  }
  if (isObj(raw)) return parseErrorBody(raw).message
  return undefined
}

/** Pulls message/code/type/param out of the error body shapes used by OpenRouter, OpenAI and xAI. */
export function parseErrorBody(body: unknown): ErrorInfo {
  if (typeof body === 'string') return body.trim().startsWith('<') ? {} : { message: str(body.trim()) }
  if (!isObj(body)) return {}
  const err = body.error
  if (isObj(err)) {
    let message = str(err.message)
    let flagged = false
    const meta = err.metadata
    if (isObj(meta)) {
      // OpenRouter wraps upstream failures ("Provider returned error"); the provider's own text is in metadata.raw.
      const raw = upstreamMessage(meta.raw)
      if (raw && raw !== message) message = message ? `${message}: ${raw}` : raw
      if (Array.isArray(meta.reasons) && meta.reasons.length > 0) flagged = true
    }
    return {
      message,
      code: codeStr(err.code),
      type: str(err.type),
      param: str(err.param),
      status: typeof err.code === 'number' ? err.code : undefined,
      flagged,
    }
  }
  if (typeof err === 'string') return { message: str(err), code: codeStr(body.code) }
  return {
    message: str(body.message) ?? str(body.detail),
    code: codeStr(body.code),
    type: str(body.type),
    param: str(body.param),
  }
}

const RE_FILTERED = /moderation|flagged|content[ _-]?(policy|filter|management)|safety (system|filter)|usage polic(y|ies)|responsible ai|content_policy_violation|moderation_blocked/i
const RE_CREDITS = /insufficient_quota|exceeded your current quota|insufficient (credits|balance|funds)|not enough credits|requires more credits|more credits|out of credits|no credits|any credits|credit balance|spending limit|key limit|payment required|balance is too low/i
const RE_KEY = /invalid[ _]api[ _]key|incorrect api key|invalid_api_key|api key (is )?(invalid|incorrect|revoked|expired|not valid|disabled)|no auth credentials|missing authentication|unauthenticated|invalid authentication|user not found/i
const RE_RATE = /rate[ _-]?limit|too many requests|requests per (min|minute|day)|tokens per min/i
const RE_CONTEXT = /context[ _]length|context window|maximum context|max(imum)? prompt length|prompt is too long|input is too long|too many tokens|token limit|tokens? exceed|exceeds? the (maximum|max)|reduce the length|string_above_max_length|request too large/i
const RE_MODEL = /model[^.]{0,60}(not found|does not exist|doesn't exist|not available|unavailable|not supported|deprecated|retired)|model_not_found|no endpoints found|no allowed providers|not a valid model/i

export function classifyError(status: number | undefined, info: ErrorInfo): ProviderErrorCode {
  const text = [info.message, info.code, info.type].filter(Boolean).join(' ')
  if (info.flagged || RE_FILTERED.test(text)) return 'content_filtered'
  if (status === 402 || RE_CREDITS.test(text)) return 'insufficient_credits'
  if (status === 401 || RE_KEY.test(text)) return 'invalid_key'
  if (status === 429 || RE_RATE.test(text)) return 'rate_limited'
  if (status === 403) return 'invalid_key'
  if (status === 413 || RE_CONTEXT.test(text)) return 'context_too_long'
  if (status === 404 || status === 502 || status === 503 || RE_MODEL.test(text)) return 'model_unavailable'
  if (status !== undefined && status >= 400 && status < 500) return 'bad_request'
  return 'unknown'
}

function title(provider: ProviderId, code: ProviderErrorCode): string {
  const name = PROVIDERS[provider].name
  switch (code) {
    case 'invalid_key':
      return `${name} rejected the API key`
    case 'insufficient_credits':
      return `Not enough ${name} credits`
    case 'rate_limited':
      return `${name} rate limit reached, try again shortly`
    case 'model_unavailable':
      return `This model is unavailable on ${name} right now`
    case 'context_too_long':
      return 'The conversation is too long for this model'
    case 'content_filtered':
      return `${name} blocked this request (content policy)`
    case 'bad_request':
      return `${name} rejected the request`
    case 'network':
      return 'Network error, check your connection'
    case 'aborted':
      return 'Stopped'
    case 'unknown':
      return `${name} returned an error`
  }
}

const KEY_PATTERNS = [
  /\bsk-or-v\d-[A-Za-z0-9]+/g,
  /\bsk-(proj-|svcacct-|admin-)?[A-Za-z0-9_-]{12,}/g,
  /\bxai-[A-Za-z0-9]{12,}/g,
  /\b(sk|xai|xa)[A-Za-z0-9_-]*\*{2,}[A-Za-z0-9_*-]*/g,
]

/** Strips anything that looks like an API key (full or masked), collapses whitespace, caps length. */
export function sanitizeMessage(message: string, apiKey?: string): string {
  let out = message
  if (apiKey && apiKey.length >= 8) out = out.split(apiKey).join('[key]')
  for (const re of KEY_PATTERNS) out = out.replace(re, '[key]')
  out = out.replace(/\s+/g, ' ').trim()
  return out.length > 240 ? `${out.slice(0, 237)}...` : out
}

export function describeError(provider: ProviderId, code: ProviderErrorCode, detail?: string): string {
  const head = title(provider, code)
  const clean = detail ? sanitizeMessage(detail) : ''
  if (!clean || code === 'aborted' || code === 'network') return head
  return `${head}: ${clean}`
}

const RE_TRANSIENT = /overload|server_error|server error|server had an error|internal[ _]error|temporar(il)?y unavailable|service unavailable|bad gateway|gateway time-?out|timed out|timeout|try again later|capacity|upstream connect/i

export function providerError(provider: ProviderId, info: ErrorInfo, status?: number, retryAfterMs?: number): ProviderError {
  const effective = status ?? info.status
  const code = classifyError(effective, info)
  const text = [info.message, info.code, info.type].filter(Boolean).join(' ')
  return new ProviderError(provider, code, describeError(provider, code, info.message), effective, {
    retryAfterMs: retryAfterMs ?? retryHintMs(info.message),
    transient: code === 'unknown' && RE_TRANSIENT.test(text),
  })
}

export function stalledError(provider: ProviderId): ProviderError {
  return new ProviderError(provider, 'network', 'The provider stopped responding.', undefined, { stalled: true })
}

/** `Retry-After` value (delay in seconds or an HTTP date) in ms. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  const v = value?.trim()
  if (!v) return undefined
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000)
  const at = Date.parse(v)
  return Number.isNaN(at) ? undefined : Math.max(0, at - now)
}

const UNIT_MS: [RegExp, number][] = [
  [/^(ms|milliseconds?)$/, 1],
  [/^(h|hrs?|hours?)$/, 3_600_000],
  [/^(m|mins?|minutes?)$/, 60_000],
  [/^(s|secs?|seconds?)$/, 1000],
]
const DURATION = String.raw`\d+(?:\.\d+)?\s*(?:milliseconds?|ms|minutes?|mins?|m|hours?|hrs?|h|seconds?|secs?|s)(?![a-z])`

const RE_RETRY_HINT = new RegExp(String.raw`(?:try again|retry)(?: in| after)\s+((?:${DURATION}\s*)+)`, 'i')

/** "Please try again in 1m20.5s" / "retry after 30 seconds" → ms. Browsers hide Retry-After from most providers' CORS responses. */
export function retryHintMs(message: string | undefined): number | undefined {
  if (!message) return undefined
  const m = RE_RETRY_HINT.exec(message)
  if (!m?.[1]) return undefined
  let total = 0
  for (const part of m[1].matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)) {
    const unit = part[2]!.toLowerCase()
    const factor = UNIT_MS.find(([re]) => re.test(unit))?.[1]
    if (factor) total += Number(part[1]) * factor
  }
  return Math.round(total)
}

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 529])
const RE_DAILY = /per[ -]?day|daily/i

/** True when sending the same request again may succeed: rate limits, 5xx / overloaded, network drops, stalls. */
export function isRetryable(err: unknown): boolean {
  if (!(err instanceof ProviderError)) return false
  switch (err.code) {
    case 'aborted':
    case 'invalid_key':
    case 'insufficient_credits':
    case 'context_too_long':
    case 'content_filtered':
      return false
    case 'rate_limited':
      // daily quotas (e.g. OpenRouter free-models-per-day) won't reset within a retry window
      return !RE_DAILY.test(err.message)
    case 'network':
      return true
    default:
      if (err.status !== undefined && RETRY_STATUS.has(err.status)) return true
      return err.code === 'unknown' && !!err.transient
  }
}

function isAbort(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError'
}

/** For failures of fetch() itself or of reading its body. */
export function transportError(provider: ProviderId, err: unknown, signal?: AbortSignal | null): ProviderError {
  if (err instanceof ProviderError) return err
  if (signal?.aborted || isAbort(err)) return new ProviderError(provider, 'aborted', 'Stopped')
  if (err instanceof TypeError || (err instanceof Error && err.name === 'TimeoutError')) {
    return new ProviderError(provider, 'network', describeError(provider, 'network'))
  }
  return toProviderError(provider, err, signal)
}

export function toProviderError(provider: ProviderId, err: unknown, signal?: AbortSignal | null): ProviderError {
  if (err instanceof ProviderError) return err
  if (signal?.aborted || isAbort(err)) return new ProviderError(provider, 'aborted', 'Stopped')
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return new ProviderError(provider, 'unknown', describeError(provider, 'unknown', message))
}
