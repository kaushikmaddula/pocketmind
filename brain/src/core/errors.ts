/**
 * OpenRouter failures → BrainError with a friendly message and a retry hint.
 * Classification rules are ported from the v1 web app (src/lib/providers/errors.ts), which proved them live.
 */
import { BrainError } from '../contracts'
import { isObj, parseJson, str } from './util'

export class ProviderFailure extends BrainError {
  constructor(
    code: BrainError['code'],
    message: string,
    retryable: boolean,
    status: number,
    readonly retryAfterMs?: number,
  ) {
    super(code, message, retryable, status)
  }
}

interface ErrorInfo {
  message?: string
  code?: string
  status?: number
  flagged?: boolean
}

export function parseErrorBody(body: unknown): ErrorInfo {
  if (typeof body === 'string') return body.trim().startsWith('<') ? {} : { message: str(body.trim()) }
  if (!isObj(body)) return {}
  const err = body.error
  if (isObj(err)) {
    let message = str(err.message)
    let flagged = false
    const meta = err.metadata
    if (isObj(meta)) {
      // OpenRouter wraps upstream failures ("Provider returned error"); the provider's own words are in metadata.raw.
      const raw = typeof meta.raw === 'string' ? meta.raw : undefined
      const inner = raw ? parseJson(raw) : undefined
      const rawMsg = inner !== undefined && typeof inner !== 'string' ? parseErrorBody(inner).message : raw?.startsWith('<') ? undefined : raw
      if (rawMsg && rawMsg !== message) message = message ? `${message}: ${rawMsg}` : rawMsg
      if (Array.isArray(meta.reasons) && meta.reasons.length > 0) flagged = true
    }
    return {
      message,
      code: typeof err.code === 'number' ? String(err.code) : str(err.code),
      status: typeof err.code === 'number' ? err.code : undefined,
      flagged,
    }
  }
  return { message: str(body.message) ?? str(err), code: str(body.code) }
}

const RE_FILTERED = /moderation|flagged|content[ _-]?(policy|filter|management)|safety (system|filter)|usage polic(y|ies)|content_policy_violation/i
const RE_CREDITS = /insufficient (credits|balance|funds)|not enough credits|requires more credits|more credits|out of credits|credit balance|spending limit|key limit|payment required/i
const RE_KEY = /invalid[ _]api[ _]key|api key (is )?(invalid|incorrect|revoked|expired|disabled)|no auth credentials|missing authentication|user not found/i
const RE_RATE = /rate[ _-]?limit|too many requests|requests per (min|minute|day)|tokens per min/i
const RE_CONTEXT = /context[ _]length|context window|maximum context|max(imum)? prompt length|prompt is too long|input is too long|too many tokens|token limit|tokens? exceed|reduce the length|request too large/i
const RE_MODEL = /model[^.]{0,60}(not found|does not exist|not available|unavailable|not supported|deprecated|retired)|model_not_found|no endpoints found|no allowed providers|not a valid model/i
const RE_TRANSIENT = /overload|server_error|server error|internal[ _]error|temporar(il)?y unavailable|service unavailable|bad gateway|gateway time-?out|timed out|timeout|try again later|capacity|upstream connect/i
const RE_DAILY = /per[ -]?day|daily/i
const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 529])

/** Strips anything that looks like an API key, collapses whitespace, caps length. */
export function sanitize(message: string): string {
  const out = message
    .replace(/\bsk-or-v\d-[A-Za-z0-9]+/g, '[key]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, '[key]')
    .replace(/\s+/g, ' ')
    .trim()
  return out.length > 240 ? `${out.slice(0, 237)}...` : out
}

export function providerFailure(status: number | undefined, info: ErrorInfo, retryAfterMs?: number): ProviderFailure {
  const s = status ?? info.status
  const text = [info.message, info.code].filter(Boolean).join(' ')
  const detail = info.message ? `: ${sanitize(info.message)}` : ''
  if (info.flagged || RE_FILTERED.test(text)) {
    return new ProviderFailure('provider_error', `The model provider blocked this request (content policy)${detail}`, false, 422)
  }
  if (s === 402 || RE_CREDITS.test(text)) {
    return new ProviderFailure('provider_error', 'Not enough OpenRouter credits — top up at openrouter.ai/settings/credits', false, 402)
  }
  if (s === 401 || s === 403 || RE_KEY.test(text)) {
    return new ProviderFailure('provider_error', `OpenRouter rejected the Brain's API key${detail}`, false, 502)
  }
  if (s === 429 || RE_RATE.test(text)) {
    return new ProviderFailure('rate_limited', `Rate limit reached, try again shortly${detail}`, !RE_DAILY.test(text), 429, retryAfterMs)
  }
  if (s === 413 || RE_CONTEXT.test(text)) {
    return new ProviderFailure('context_too_long', 'The conversation is too long for this model', false, 413)
  }
  if (s === 404 || RE_MODEL.test(text)) {
    return new ProviderFailure('model_unavailable', `This model is unavailable right now${detail}`, false, 503)
  }
  const retryable = (s !== undefined && RETRY_STATUS.has(s)) || RE_TRANSIENT.test(text)
  return new ProviderFailure('provider_error', `The model provider returned an error${detail}`, retryable, s && s >= 400 ? 502 : 502, retryAfterMs)
}

export function networkFailure(): ProviderFailure {
  return new ProviderFailure('provider_error', "Couldn't reach OpenRouter", true, 502)
}

export function stalledFailure(): ProviderFailure {
  return new ProviderFailure('provider_error', 'The model stopped responding', true, 504)
}

export function cancelled(): BrainError {
  return new BrainError('cancelled', 'Stopped', false, 499)
}

/** Retry-After / retry-after-ms headers → ms. */
export function retryAfterOf(res: Response): number | undefined {
  const ms = Number(res.headers.get('retry-after-ms'))
  if (Number.isFinite(ms) && ms > 0) return Math.round(ms)
  const v = res.headers.get('retry-after')?.trim()
  if (!v) return undefined
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000)
  const at = Date.parse(v)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}

export async function readFailure(res: Response): Promise<ProviderFailure> {
  let text = ''
  try {
    text = await res.text()
  } catch {
    // classify by status alone
  }
  const parsed = parseJson(text)
  return providerFailure(res.status, parseErrorBody(parsed === undefined ? text : parsed), retryAfterOf(res))
}
