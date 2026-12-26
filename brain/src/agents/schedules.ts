/**
 * Schedules: cron jobs in the owner's time zone, fired by core's durable timers ("agents:schedule:<id>").
 * Kinds: prompt (run + notify), watch (run, check a condition, notify once per new match), briefing, review.
 * Every run is recorded as a Task, so it shows in the Tasks inbox with its steps and cost.
 */
import { GENERATION_MODEL } from '../core/generation'
import type { BrainSettings, Schedule, TaskKind } from '../../../shared/protocol'
import type { Id } from '../../../shared/protocol'
import type { Db, Route, RouteContext, RunContext, SqlValue } from '../contracts'
import { newId } from '../core/api'
import { getAssistant } from './assistants'
import { buildBriefing } from './briefing'
import { CronError, describeCron, nextRun, nextRuns, parseCron } from './cron'
import { badRequest, bool, handle, json, notFound, oneOf, readJson, str } from './lib/http'
import { clip, errorMessage } from './lib/ctx'
import { formatLocal, safeTz } from './lib/time'
import { buildReview } from './review'
import { runAgent } from './subagent'
import { insertTask, startTask, type TaskOutput, type TaskRunner } from './tasks'

export const SCHEDULE_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    cron TEXT NOT NULL,
    prompt TEXT NOT NULL DEFAULT '',
    condition TEXT,
    assistant_id TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    notify INTEGER NOT NULL DEFAULT 1,
    last_run_at INTEGER,
    next_run_at INTEGER,
    last_result TEXT,
    last_match TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
]

export const TIMER_PREFIX = 'agents:schedule:'
/** The morning briefing schedule mirrors settings.briefing (enabled + time). */
export const BRIEFING_SCHEDULE_ID = 'builtin-briefing'

type Kind = Schedule['kind']
const KINDS: readonly Kind[] = ['prompt', 'briefing', 'watch', 'review']
type Row = Record<string, SqlValue>

function rowToSchedule(r: Row): Schedule {
  return {
    id: String(r.id),
    title: String(r.title),
    kind: String(r.kind) as Kind,
    cron: String(r.cron),
    prompt: String(r.prompt ?? ''),
    condition: r.condition == null ? undefined : String(r.condition),
    assistantId: r.assistant_id == null ? undefined : String(r.assistant_id),
    enabled: Number(r.enabled) === 1,
    notify: Number(r.notify) === 1,
    lastRunAt: r.last_run_at == null ? undefined : Number(r.last_run_at),
    nextRunAt: r.next_run_at == null ? undefined : Number(r.next_run_at),
    lastResult: r.last_result == null ? undefined : String(r.last_result),
    createdAt: Number(r.created_at),
  }
}

export function getSchedule(db: Db, id: Id): Schedule | undefined {
  const r = db.one<Row>(`SELECT * FROM schedules WHERE id = ?`, id)
  return r ? rowToSchedule(r) : undefined
}

export function listSchedules(db: Db): Schedule[] {
  return db.all<Row>(`SELECT * FROM schedules ORDER BY created_at ASC`).map(rowToSchedule)
}

const tzOf = (s: BrainSettings) => safeTz(s.timezone)

/** Validates a cron string and returns its next run, or throws a 400 with a readable reason. */
export function checkCron(expr: string, now: number, tz: string): number {
  try {
    const c = parseCron(expr)
    const next = nextRun(c, now, tz)
    if (next === undefined) throw badRequest(`"${expr}" never runs`)
    return next
  } catch (err) {
    if (err instanceof CronError) throw badRequest(`Invalid cron "${expr}": ${err.message}`)
    throw err
  }
}

/** Arms (or clears) the durable timer for a schedule and stores next_run_at. */
export function arm(rc: Pick<RouteContext, 'db' | 'timers' | 'settings' | 'now'>, s: Schedule): number | undefined {
  const key = TIMER_PREFIX + s.id
  if (!s.enabled) {
    rc.timers.clear(key)
    rc.db.run(`UPDATE schedules SET next_run_at = NULL WHERE id = ?`, s.id)
    return undefined
  }
  let next: number | undefined
  try {
    next = nextRun(parseCron(s.cron), rc.now().getTime(), tzOf(rc.settings()))
  } catch {
    next = undefined
  }
  if (next === undefined) rc.timers.clear(key)
  else rc.timers.set(key, next)
  rc.db.run(`UPDATE schedules SET next_run_at = ? WHERE id = ?`, next ?? null, s.id)
  return next
}

/** Re-arms any enabled schedule whose timer went missing (cheap; called on list). */
export function syncTimers(rc: RouteContext): void {
  const armed = new Set(rc.timers.list(TIMER_PREFIX).map((t) => t.key))
  for (const s of listSchedules(rc.db)) {
    if (s.enabled && !armed.has(TIMER_PREFIX + s.id)) arm(rc, s)
  }
}

/** Keeps the built-in briefing schedule in line with settings.briefing ("07:30" → "30 7 * * *"). */
export function syncBriefingSchedule(rc: RouteContext): void {
  const b = rc.settings().briefing
  const existing = getSchedule(rc.db, BRIEFING_SCHEDULE_ID)
  if (!b) return
  const m = /^(\d{1,2}):(\d{2})$/.exec(b.time ?? '')
  const cron = m ? `${Number(m[2])} ${Number(m[1])} * * *` : '30 7 * * *'
  const now = rc.now().getTime()
  if (!existing) {
    if (!b.enabled) return
    rc.db.run(
      `INSERT INTO schedules (id, title, kind, cron, prompt, enabled, notify, created_at, updated_at) VALUES (?, 'Morning briefing', 'briefing', ?, '', 1, 1, ?, ?)`,
      BRIEFING_SCHEDULE_ID,
      cron,
      now,
      now,
    )
    arm(rc, getSchedule(rc.db, BRIEFING_SCHEDULE_ID) as Schedule)
    return
  }
  if (existing.cron !== cron || existing.enabled !== !!b.enabled) {
    rc.db.run(`UPDATE schedules SET cron = ?, enabled = ?, updated_at = ? WHERE id = ?`, cron, b.enabled ? 1 : 0, now, BRIEFING_SCHEDULE_ID)
    arm(rc, getSchedule(rc.db, BRIEFING_SCHEDULE_ID) as Schedule)
  }
}

export function createSchedule(rc: RouteContext, body: Record<string, unknown>): Schedule {
  const kind = oneOf(body, 'kind', KINDS) ?? 'prompt'
  const cron = (str(body, 'cron', { required: true, max: 120 }) as string).trim()
  const prompt = str(body, 'prompt', { required: kind === 'prompt' || kind === 'watch', max: 8000 }) ?? ''
  const condition = str(body, 'condition', { required: kind === 'watch', max: 1000 })
  const assistantId = str(body, 'assistantId', { max: 100 })
  if (assistantId && !getAssistant(rc.db, assistantId)) throw badRequest('Unknown assistantId')
  const title = str(body, 'title', { max: 120 }) ?? defaultTitle(kind, prompt)
  const now = rc.now().getTime()
  checkCron(cron, now, tzOf(rc.settings()))
  const id = newId()
  rc.db.run(
    `INSERT INTO schedules (id, title, kind, cron, prompt, condition, assistant_id, enabled, notify, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    title,
    kind,
    cron,
    prompt,
    condition ?? null,
    assistantId ?? null,
    bool(body, 'enabled') === false ? 0 : 1,
    bool(body, 'notify') === false ? 0 : 1,
    now,
    now,
  )
  const s = getSchedule(rc.db, id) as Schedule
  arm(rc, s)
  return getSchedule(rc.db, id) as Schedule
}

function defaultTitle(kind: Kind, prompt: string): string {
  if (kind === 'briefing') return 'Morning briefing'
  if (kind === 'review') return 'Weekly review'
  return clip(prompt.replace(/\s+/g, ' '), 60) || 'Scheduled task'
}

export function patchSchedule(rc: RouteContext, id: Id, body: Record<string, unknown>): Schedule {
  const s = getSchedule(rc.db, id)
  if (!s) throw notFound('Schedule')
  const sets: string[] = []
  const vals: SqlValue[] = []
  const set = (col: string, v: SqlValue) => {
    sets.push(`${col} = ?`)
    vals.push(v)
  }
  const cron = str(body, 'cron', { max: 120 })?.trim()
  if (cron !== undefined) {
    checkCron(cron, rc.now().getTime(), tzOf(rc.settings()))
    set('cron', cron)
  }
  const title = str(body, 'title', { max: 120 })
  if (title !== undefined) set('title', title)
  const prompt = str(body, 'prompt', { max: 8000 })
  if (prompt !== undefined) set('prompt', prompt)
  if (body.condition === null) set('condition', null)
  else {
    const condition = str(body, 'condition', { max: 1000 })
    if (condition !== undefined) set('condition', condition)
  }
  const kind = oneOf(body, 'kind', KINDS)
  if (kind !== undefined) set('kind', kind)
  if (body.assistantId === null) set('assistant_id', null)
  else {
    const assistantId = str(body, 'assistantId', { max: 100 })
    if (assistantId !== undefined) {
      if (!getAssistant(rc.db, assistantId)) throw badRequest('Unknown assistantId')
      set('assistant_id', assistantId)
    }
  }
  const enabled = bool(body, 'enabled')
  if (enabled !== undefined) set('enabled', enabled ? 1 : 0)
  const notify = bool(body, 'notify')
  if (notify !== undefined) set('notify', notify ? 1 : 0)
  if (sets.length) {
    set('updated_at', rc.now().getTime())
    rc.db.run(`UPDATE schedules SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
  }
  const updated = getSchedule(rc.db, id) as Schedule
  if (updated.kind === 'watch' && !updated.condition) throw badRequest('A watch needs a condition')
  arm(rc, updated)
  return getSchedule(rc.db, id) as Schedule
}

// ───────────── running ─────────────

const TASK_KIND: Record<Kind, TaskKind> = { prompt: 'schedule', watch: 'watch', briefing: 'briefing', review: 'review' }

/** Starts one run of a schedule as a task. `manual` = POST /run (doesn't move the cron timer). */
export function runScheduleNow(rc: RouteContext, s: Schedule): Id {
  const now = rc.now().getTime()
  const task = insertTask(
    rc.db,
    {
      kind: TASK_KIND[s.kind],
      title: s.title,
      prompt: s.kind === 'watch' ? `${s.prompt}\n\nNotify when: ${s.condition ?? ''}` : s.prompt || s.title,
      assistantId: s.assistantId,
      scheduleId: s.id,
      options: { notify: s.notify },
    },
    now,
  )
  rc.db.run(`UPDATE schedules SET last_run_at = ? WHERE id = ?`, now, s.id)
  startTask(rc, task, runnerFor(s))
  return task.id
}

function saveResult(ctx: RunContext, id: Id, text: string) {
  ctx.db.run(`UPDATE schedules SET last_result = ?, updated_at = ? WHERE id = ?`, clip(text, 4000), ctx.now().getTime(), id)
}

function runnerFor(s: Schedule): TaskRunner {
  switch (s.kind) {
    case 'briefing':
      return async (ctx) => {
        const b = await buildBriefing(ctx)
        saveResult(ctx, s.id, b.markdown)
        return {
          text: b.markdown,
          costUsd: b.costUsd,
          notify: s.notify ? { title: 'Your morning briefing', body: clip(b.headline, 180) } : null,
        }
      }
    case 'review':
      return async (ctx) => {
        const r = await buildReview(ctx)
        saveResult(ctx, s.id, r.markdown)
        return { text: r.markdown, costUsd: r.costUsd, notify: s.notify ? { title: 'Your weekly review', body: clip(r.headline, 180) } : null }
      }
    case 'watch':
      return (ctx) => runWatch(ctx, s)
    default:
      return async (ctx) => {
        const r = await runAgent(
          { role: s.assistantId ? 'custom' : 'operator', task: s.prompt, assistantId: s.assistantId, maxSteps: 12 },
          ctx,
          { stream: true, title: s.title },
        )
        if (r.stopped === 'error') throw new Error(r.text)
        saveResult(ctx, s.id, r.text)
        return { text: r.text, citations: r.citations, costUsd: r.costUsd, model: r.model, notify: s.notify ? undefined : null }
      }
  }
}

const WATCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['met', 'summary', 'key'],
  properties: {
    met: { type: 'boolean' },
    summary: { type: 'string', description: 'one sentence for the notification' },
    key: { type: 'string', description: 'short canonical id of the observed state, e.g. "price=58999@amazon.in"' },
  },
}

export interface WatchVerdict {
  met: boolean
  summary: string
  key: string
}

/** True when this match is new (not the same state we already alerted about). */
export function isNewMatch(verdict: WatchVerdict, lastKey: string | undefined): boolean {
  if (!verdict.met) return false
  const norm = (k: string) => k.toLowerCase().replace(/\s+/g, '')
  return !lastKey || norm(lastKey) !== norm(verdict.key)
}

async function runWatch(ctx: RunContext, s: Schedule): Promise<TaskOutput> {
  const observe = await runAgent(
    {
      role: s.assistantId ? 'custom' : 'shopper',
      assistantId: s.assistantId,
      task: `${s.prompt}\n\nReport the current, exact facts needed to decide this condition: "${s.condition}". Include numbers, statuses and source URLs. Do not decide the condition yourself.`,
      tools: s.assistantId ? undefined : ['web_search', 'web_fetch', 'convert_currency', 'github_*', 'vercel_*', 'gmail_search', 'get_time'],
      maxSteps: 8,
    },
    ctx,
    { title: `Checking: ${s.title}`, publicQuery: s.prompt },
  )
  if (observe.stopped === 'error') throw new Error(observe.text)
  const settings = ctx.settings()
  const check = ctx.step('check', 'Is the condition met?', { model: GENERATION_MODEL })
  let verdict: WatchVerdict
  try {
    verdict = await ctx.models.json<WatchVerdict>({
      model: GENERATION_MODEL,
      feature: 'watch',
      maxTokens: 400,
      signal: ctx.signal,
      responseSchema: { name: 'watch_check', schema: WATCH_SCHEMA },
      messages: [
        { role: 'system', content: 'You decide whether a watch condition is met, strictly from the observation. If the observation is missing the needed fact, met=false.' },
        { role: 'user', content: `Condition: ${s.condition}\n\nObservation (${formatLocal(ctx.now().getTime(), tzOf(settings))}):\n${clip(observe.text, 8000)}` },
      ],
    })
  } catch (err) {
    check.fail(errorMessage(err))
    throw err
  }
  const row = ctx.db.one<{ last_match: string | null }>(`SELECT last_match FROM schedules WHERE id = ?`, s.id)
  const fresh = isNewMatch(verdict, row?.last_match ?? undefined)
  // remember the matched state; clear it when the condition stops holding so the next match alerts again
  ctx.db.run(`UPDATE schedules SET last_match = ? WHERE id = ?`, verdict.met ? verdict.key : null, s.id)
  check.done(`${verdict.met ? (fresh ? 'Met (new)' : 'Met (already alerted)') : 'Not met'}: ${verdict.summary}`)
  const text = `**${verdict.met ? 'Condition met' : 'Not yet'}:** ${verdict.summary}\n\n${observe.text}`
  saveResult(ctx, s.id, text)
  return {
    text,
    citations: observe.citations,
    costUsd: observe.costUsd,
    model: observe.model,
    notify: fresh && s.notify ? { title: `Watch: ${clip(s.title, 60)}`, body: clip(verdict.summary, 180) } : null,
  }
}

/** core → module timer callback; key arrives without the "agents:" prefix. */
export async function onScheduleTimer(key: string, rc: RouteContext): Promise<void> {
  const id = key.startsWith('schedule:') ? key.slice('schedule:'.length) : undefined
  if (!id) return
  const s = getSchedule(rc.db, id)
  if (!s || !s.enabled) return
  // re-arm first: a crash during the run must not stop future runs
  arm(rc, s)
  try {
    runScheduleNow(rc, s)
  } catch (err) {
    console.error('schedule run failed to start', id, errorMessage(err))
  }
}

/** Preview helper for clients: next N run times, local and epoch. */
export function preview(cron: string, now: number, tz: string, count = 3) {
  const c = parseCron(cron)
  return { description: describeCron(c), timezone: tz, next: nextRuns(c, now, tz, count).map((t) => ({ at: t, local: formatLocal(t, tz) })) }
}

export const scheduleRoutes: Route[] = [
  {
    method: 'GET',
    path: '/v1/schedules',
    handler: handle((_req, _p, ctx) => {
      syncBriefingSchedule(ctx)
      syncTimers(ctx)
      return json({ schedules: listSchedules(ctx.db) })
    }),
  },
  {
    method: 'POST',
    path: '/v1/schedules',
    handler: handle(async (req, _p, ctx) => json(createSchedule(ctx, await readJson(req)), 201)),
  },
  {
    method: 'GET',
    path: '/v1/schedules/preview',
    handler: handle((req, _p, ctx) => {
      const cron = new URL(req.url).searchParams.get('cron') ?? ''
      const tz = tzOf(ctx.settings())
      try {
        checkCron(cron, ctx.now().getTime(), tz)
        return json(preview(cron, ctx.now().getTime(), tz, 3))
      } catch (err) {
        if (err instanceof CronError) throw badRequest(err.message)
        throw err
      }
    }),
  },
  {
    method: 'GET',
    path: '/v1/schedules/:id',
    handler: handle((_req, p, ctx) => {
      const s = getSchedule(ctx.db, p.id ?? '')
      if (!s) throw notFound('Schedule')
      return json(s)
    }),
  },
  {
    method: 'PATCH',
    path: '/v1/schedules/:id',
    handler: handle(async (req, p, ctx) => json(patchSchedule(ctx, p.id ?? '', await readJson(req)))),
  },
  {
    method: 'DELETE',
    path: '/v1/schedules/:id',
    handler: handle((_req, p, ctx) => {
      const id = p.id ?? ''
      const { rowsWritten } = ctx.db.run(`DELETE FROM schedules WHERE id = ?`, id)
      if (!rowsWritten) throw notFound('Schedule')
      ctx.timers.clear(TIMER_PREFIX + id)
      return json({ ok: true })
    }),
  },
  {
    method: 'POST',
    path: '/v1/briefing/run',
    handler: handle((_req, _p, ctx) => {
      syncBriefingSchedule(ctx)
      // works even when the daily briefing is switched off: a one-off run with the same settings
      const s: Schedule = getSchedule(ctx.db, BRIEFING_SCHEDULE_ID) ?? {
        id: BRIEFING_SCHEDULE_ID,
        title: 'Morning briefing',
        kind: 'briefing',
        cron: '30 7 * * *',
        prompt: '',
        enabled: false,
        notify: true,
        createdAt: ctx.now().getTime(),
      }
      return json({ ok: true, taskId: runScheduleNow(ctx, s) }, 202)
    }),
  },
  {
    method: 'POST',
    path: '/v1/schedules/:id/run',
    handler: handle((_req, p, ctx) => {
      const s = getSchedule(ctx.db, p.id ?? '')
      if (!s) throw notFound('Schedule')
      const taskId = runScheduleNow(ctx, s)
      return json({ ok: true, taskId }, 202)
    }),
  },
]
