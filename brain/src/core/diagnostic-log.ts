/** Owner-only diagnostic journal. Never pass event bodies, paths, exception text or tool arguments to storage. */
import type { BrainEvent } from '../../../shared/protocol'
import type { Db, Timers } from '../contracts'
import { VERSION, badRequest, isObj } from './util'

const DAY = 86_400_000
export const KEEP_DAYS = 31
const timerKey = 'core:diagnostic-prune'
export function schedulePrune(db: Db, timers: Timers, now = Date.now()) {
  db.run('DELETE FROM diagnostic_log WHERE at < ?', now - KEEP_DAYS * DAY)
  if (!timers.list(timerKey).length) timers.set(timerKey, now + DAY)
}

const mobileEvents = new Set(['chart_open', 'chart_invalid', 'chart_render_failed', 'voice_started', 'voice_finished',
  'voice_denied', 'voice_unavailable', 'voice_interrupted', 'voice_failed', 'chat_retry', 'chat_resume',
  'chat_disconnect', 'chat_rejected', 'chat_queued', 'chat_send', 'chat_finish', 'chat_failed', 'screen_error'])
const categories = new Set(['reasoning_only', 'empty', 'length', 'interrupted', 'invalid_citations', 'timeout', 'provider_error',
  'context_too_long', 'rate_limited', 'filtered', 'credits', 'model_unavailable', 'cancelled', 'budget_exceeded',
  'unauthorized', 'not_found', 'bad_request', 'tool_error', 'internal', 'error', 'content_filter', 'network'])
const failure = (value?: string) => value && categories.has(value) ? value : 'other'
type Data = Record<string, string | number | boolean>
function write(db: Db, kind: string, fields: Data, run?: string) {
  try {
    db.run('INSERT INTO diagnostic_log (at,kind,run,fields) VALUES (?,?,?,?)',
      Date.now(), kind, run ?? null, JSON.stringify({ version: VERSION, ...fields }))
  } catch {
    // Diagnostics must never prevent an answer or expose a payload through the console.
    console.warn('Diagnostic journal unavailable')
  }
}

export function recordMobile(db: Db, body: unknown) {
  if (!isObj(body) || typeof body.event !== 'string' || !mobileEvents.has(body.event)) throw badRequest('Unknown diagnostic event')
  const build = typeof body.build === 'string' && /^\d{1,8}$/.test(body.build) ? body.build : 'unknown'
  write(db, 'mobile', { event: body.event, build })
}

// The route is the pre-registered template (e.g. /v1/tasks/:id), never a request URL.
export function recordRequest(db: Db, template: string, method: string, status: number, elapsed: number) {
  if (template.startsWith('/v1/diagnostics/log') || template === '/v1/health') return
  write(db, 'request', { route: template, method, status, ms: elapsed })
}

export function recordEvent(db: Db, run: string, event: BrainEvent) {
  switch (event.type) {
    case 'step': {
      const s = event.step
      if (!s.endedAt || s.status === 'running' || s.status === 'waiting') return
      const writer = s.kind === 'agent' && s.name === 'writer'
      const data: Data = { stage: writer ? 'writer' : s.kind, status: s.status, ms: Math.max(0, s.endedAt - s.startedAt) }
      // Only the known category tokens ever leave the step. Other details can contain user text.
      if (writer && s.detail) {
        const codes = s.detail.match(/[a-z_]+/g)?.filter(word => categories.has(word)) ?? []
        if (codes.length) data.cause = codes.slice(0, 2).join('/')
        data.retried = s.detail.includes('retry after') || s.detail.includes('→')
      }
      write(db, 'step', data, run)
      break
    }
    case 'run': write(db, 'start', { task: !!event.taskId }, run); break
    case 'error': write(db, 'error', { code: failure(event.code), retryable: event.retryable }, run); break
    case 'done': {
      const m = event.message
      write(db, 'answer', { status: m.status, citations: m.citations?.length ?? 0,
        inputTokens: m.usage?.inputTokens ?? 0, outputTokens: m.usage?.outputTokens ?? 0,
        reasoningTokens: m.usage?.reasoningTokens ?? 0, hasText: !!m.text.trim(),
        charts: m.artifacts?.filter(a => a.kind === 'chart').length ?? 0 }, run)
      break
    }
    case 'artifact': write(db, 'artifact', { chart: event.artifact.kind === 'chart' }, run); break
    case 'route': write(db, 'route', { effort: event.effort }, run); break
  }
}

export function diagnosticLog(db: Db, before = Number.MAX_SAFE_INTEGER, limit = 100) {
  if (!Number.isSafeInteger(before) || before <= 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw badRequest('Invalid diagnostic page')
  }
  const rows = db.all<{ id: number; at: number; kind: string; run: string | null; fields: string }>(
    'SELECT id,at,kind,run,fields FROM diagnostic_log WHERE id < ? AND at >= ? ORDER BY id DESC LIMIT ?',
    before, Date.now() - KEEP_DAYS * DAY, limit + 1)
  const events = rows.slice(0, limit).map(({ fields, ...r }) => ({ ...r, ...JSON.parse(fields) }))
  return { retentionDays: KEEP_DAYS, events, next: rows.length > limit ? events.at(-1)?.id : undefined }
}
