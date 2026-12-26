/**
 * Background tasks: deep research and agent runs that keep going when the phone sleeps.
 * Each task gets its own run (core's SSE stream, resumable), a step trace saved on the row, a push when done,
 * and — if it came from a chat — its result appended to that conversation.
 */
import type { Citation, Step, Task, TaskCreate, TaskKind } from '../../../shared/protocol'
import type { Id } from '../../../shared/protocol'
import type { ApprovalRequest, Db, Route, RouteContext, RunContext, SqlValue, StepHandle, StepKind } from '../contracts'
import { appendMessage, newId } from '../core/api'
import { getAssistant } from './assistants'
import { badRequest, handle, intParam, json, notFound, oneOf, readJson, str } from './lib/http'
import { clip, errorMessage, isAbort, withOverrides } from './lib/ctx'
import { runResearch, type ResearchDepth } from './research'
import { runAgent } from './subagent'

export const TASK_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    prompt TEXT NOT NULL,
    assistant_id TEXT,
    conversation_id TEXT,
    schedule_id TEXT,
    run_id TEXT,
    options TEXT,
    result TEXT,
    citations TEXT,
    artifacts TEXT,
    steps TEXT NOT NULL DEFAULT '[]',
    cost_usd REAL NOT NULL DEFAULT 0,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS tasks_by_status ON tasks (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS tasks_by_schedule ON tasks (schedule_id, created_at)`,
]

type Row = Record<string, SqlValue>
type Status = Task['status']
const STATUSES: readonly Status[] = ['queued', 'running', 'waiting', 'done', 'error', 'cancelled']
const ACTIVE: Status[] = ['queued', 'running', 'waiting']

/** In-memory handles for tasks running in this Durable Object instance. */
const active = new Map<Id, AbortController>()

function parseJson<T>(v: SqlValue | undefined, fallback: T): T {
  if (typeof v !== 'string' || !v) return fallback
  try {
    return JSON.parse(v) as T
  } catch {
    return fallback
  }
}

export interface TaskRow extends Task {
  runId?: Id
  options: TaskOptions
}

export interface TaskOptions {
  depth?: ResearchDepth
  notify?: boolean
  /** schedule-run metadata */
  [key: string]: unknown
}

function rowToTask(r: Row): TaskRow {
  return {
    id: String(r.id),
    kind: String(r.kind) as TaskKind,
    title: String(r.title),
    status: String(r.status) as Status,
    prompt: String(r.prompt),
    assistantId: r.assistant_id == null ? undefined : String(r.assistant_id),
    conversationId: r.conversation_id == null ? undefined : String(r.conversation_id),
    scheduleId: r.schedule_id == null ? undefined : String(r.schedule_id),
    runId: r.run_id == null ? undefined : String(r.run_id),
    options: parseJson<TaskOptions>(r.options, {}),
    result: r.result == null ? undefined : String(r.result),
    citations: parseJson<Citation[] | undefined>(r.citations, undefined),
    artifacts: parseJson<Task['artifacts']>(r.artifacts, undefined),
    steps: parseJson<Step[]>(r.steps, []),
    costUsd: Number(r.cost_usd ?? 0),
    error: r.error == null ? undefined : String(r.error),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    finishedAt: r.finished_at == null ? undefined : Number(r.finished_at),
  }
}

/** What clients see (internal fields stripped). */
export function publicTask(t: TaskRow): Task {
  const { runId: _r, options: _o, ...task } = t
  return task
}

export function getTask(db: Db, id: Id): TaskRow | undefined {
  const r = db.one<Row>(`SELECT * FROM tasks WHERE id = ?`, id)
  return r ? rowToTask(r) : undefined
}

export function listTasks(db: Db, opts: { status?: Status[]; limit?: number; since?: number; scheduleId?: Id } = {}): TaskRow[] {
  const where: string[] = []
  const params: SqlValue[] = []
  if (opts.status?.length) {
    where.push(`status IN (${opts.status.map(() => '?').join(',')})`)
    params.push(...opts.status)
  }
  if (opts.since) {
    where.push(`updated_at >= ?`)
    params.push(opts.since)
  }
  if (opts.scheduleId) {
    where.push(`schedule_id = ?`)
    params.push(opts.scheduleId)
  }
  const sql = `SELECT * FROM tasks ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`
  return db.all<Row>(sql, ...params, opts.limit ?? 50).map(rowToTask)
}

export function insertTask(
  db: Db,
  init: { kind: TaskKind; title: string; prompt: string; assistantId?: Id; conversationId?: Id; scheduleId?: Id; options?: TaskOptions },
  now: number,
): TaskRow {
  const id = newId()
  db.run(
    `INSERT INTO tasks (id, kind, title, status, prompt, assistant_id, conversation_id, schedule_id, options, steps, cost_usd, created_at, updated_at)
     VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, '[]', 0, ?, ?)`,
    id,
    init.kind,
    init.title,
    init.prompt,
    init.assistantId ?? null,
    init.conversationId ?? null,
    init.scheduleId ?? null,
    JSON.stringify(init.options ?? {}),
    now,
    now,
  )
  return getTask(db, id) as TaskRow
}

const COLUMNS: Record<string, string> = {
  status: 'status',
  runId: 'run_id',
  result: 'result',
  error: 'error',
  costUsd: 'cost_usd',
  finishedAt: 'finished_at',
  title: 'title',
}

export function updateTask(db: Db, id: Id, patch: Partial<Omit<TaskRow, 'steps' | 'citations' | 'artifacts'>> & { steps?: Step[]; citations?: Citation[]; artifacts?: Task['artifacts'] }, now: number): void {
  const sets: string[] = ['updated_at = ?']
  const vals: SqlValue[] = [now]
  for (const [key, col] of Object.entries(COLUMNS)) {
    if (key in patch) {
      sets.push(`${col} = ?`)
      vals.push(((patch as Record<string, unknown>)[key] as SqlValue | undefined) ?? null)
    }
  }
  if (patch.steps) {
    sets.push('steps = ?')
    vals.push(JSON.stringify(patch.steps))
  }
  if (patch.citations) {
    sets.push('citations = ?')
    vals.push(JSON.stringify(patch.citations))
  }
  if (patch.artifacts) {
    sets.push('artifacts = ?')
    vals.push(JSON.stringify(patch.artifacts))
  }
  db.run(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
}

/** A task left "running" by a Durable Object restart can never finish; say so instead of spinning forever. */
export function reapInterrupted(db: Db, now: number): void {
  const stale = db.all<Row>(`SELECT id FROM tasks WHERE status IN ('queued','running','waiting') AND updated_at < ?`, now - 90_000)
  for (const r of stale) {
    const id = String(r.id)
    if (active.has(id)) continue
    updateTask(db, id, { status: 'error', error: 'Interrupted: the Brain restarted while this was running. Run it again.', finishedAt: now }, now)
  }
}

// ───────────── running ─────────────

export interface TaskOutput {
  incomplete?: boolean
  text: string
  citations?: Citation[]
  artifacts?: Task['artifacts']
  costUsd: number
  model?: string
  /** push title/body; omit to use defaults; null = don't notify */
  notify?: { title: string; body: string } | null
}

export type TaskRunner = (ctx: RunContext, task: TaskRow) => Promise<TaskOutput>

/**
 * Wraps a run's context so the task row mirrors what happens: steps are captured (upsert by id) and saved,
 * the status flips to "waiting" while an approval is pending, and cancel aborts everything below.
 */
export function taskContext(run: RunContext, taskId: Id, controller: AbortController): { ctx: RunContext; steps: () => Step[] } {
  const steps = new Map<Id, Step>()
  const db = run.db
  let saveQueued = false
  const save = () => {
    if (saveQueued) return
    saveQueued = true
    queueMicrotask(() => {
      saveQueued = false
      updateTask(db, taskId, { steps: [...steps.values()] }, run.now().getTime())
    })
  }
  const upsert = (s: Step) => {
    steps.set(s.id, { ...steps.get(s.id), ...s })
    save()
  }
  const signal = AbortSignal.any([run.signal, controller.signal])
  const ctx = withOverrides(run, {
    signal,
    emit(event) {
      if (event.type === 'step') upsert(event.step)
      run.emit(event)
    },
    step(kind: StepKind, title: string, opts?: { name?: string; parentId?: Id; model?: string }): StepHandle {
      const h = run.step(kind, title, opts)
      const base: Step = { id: h.id, kind, title, status: 'running', name: opts?.name, parentId: opts?.parentId, model: opts?.model, startedAt: run.now().getTime() }
      upsert(base)
      return {
        id: h.id,
        update(patch) {
          h.update(patch)
          upsert({ ...(steps.get(h.id) ?? base), ...patch })
        },
        done(detail) {
          h.done(detail)
          upsert({ ...(steps.get(h.id) ?? base), status: 'done', detail: detail ?? steps.get(h.id)?.detail, endedAt: run.now().getTime() })
        },
        fail(detail) {
          h.fail(detail)
          upsert({ ...(steps.get(h.id) ?? base), status: 'error', detail, endedAt: run.now().getTime() })
        },
      }
    },
    async requestApproval(req: ApprovalRequest) {
      updateTask(db, taskId, { status: 'waiting' }, run.now().getTime())
      try {
        return await run.requestApproval(req)
      } finally {
        if (!signal.aborted) updateTask(db, taskId, { status: 'running' }, run.now().getTime())
      }
    },
  })
  return { ctx, steps: () => [...steps.values()] }
}

/** Starts a task in the background on its own run. Returns immediately with the run id. */
export function startTask(rc: RouteContext, task: TaskRow, runner: TaskRunner): Id {
  const run = rc.createRun({ taskId: task.id, conversationId: task.conversationId, assistantId: task.assistantId })
  run.webOff = run.settings().webSearchDefault === 'off'
  const controller = new AbortController()
  active.set(task.id, controller)
  const now = () => rc.now().getTime()
  updateTask(rc.db, task.id, { status: 'running', runId: run.runId }, now())

  const { ctx, steps } = taskContext(run, task.id, controller)
  const work = (async () => {
    try {
      const out = await runner(ctx, task)
      const finishedAt = now()
      out.incomplete = task.kind === 'research' && (!out.citations?.length || steps().some(s => s.status === 'error' &&
        (s.name === 'writer' || (s.kind === 'check' && s.detail === 'Could not verify the answer. Showing Exa sources.'))))
      const problem = out.incomplete ? 'Research could not produce a complete answer.' : undefined
      updateTask(rc.db, task.id, { status: problem ? 'error' : 'done', error: problem, result: out.text, citations: out.citations ?? [], artifacts: out.artifacts ?? [], costUsd: out.costUsd, steps: steps(), finishedAt }, finishedAt)
      const message = postResult(rc, task, out)
      run.emit({ type: 'done', message: message ?? syntheticMessage(task, out, finishedAt) })
      if (out.notify !== null && task.options.notify !== false) {
        const n = problem ? { title: 'Research needs attention', body: problem } : out.notify ?? { title: `Done: ${clip(task.title, 60)}`, body: clip(out.text.replace(/[#*_`>]/g, '').replace(/\s+/g, ' '), 180) }
        await run.notify(n.title, n.body, { kind: 'task', taskId: task.id, ...(task.conversationId ? { conversationId: task.conversationId } : {}) }).catch(() => {})
      }
    } catch (err) {
      const cancelled = controller.signal.aborted || isAbort(err, ctx.signal)
      const finishedAt = now()
      updateTask(rc.db, task.id, { status: cancelled ? 'cancelled' : 'error', error: cancelled ? 'Cancelled' : errorMessage(err), steps: steps(), finishedAt }, finishedAt)
      run.emit(cancelled ? { type: 'error', code: 'cancelled', message: 'Task cancelled', retryable: false } : { type: 'error', code: 'internal', message: errorMessage(err), retryable: true })
      if (!cancelled && task.options.notify !== false) {
        await run.notify(`Failed: ${clip(task.title, 60)}`, clip(errorMessage(err), 180), { kind: 'task', taskId: task.id }).catch(() => {})
      }
    } finally {
      active.delete(task.id)
    }
  })()
  rc.waitUntil(work)
  return run.runId
}

function syntheticMessage(task: TaskRow, out: TaskOutput, at: number) {
  return {
    id: task.id,
    conversationId: task.conversationId ?? '',
    role: 'assistant' as const,
    text: out.text,
    citations: out.citations,
    artifacts: out.artifacts,
    model: out.model,
    status: out.incomplete ? 'error' as const : 'complete' as const,
    createdAt: at,
  }
}

function postResult(rc: RouteContext, task: TaskRow, out: TaskOutput) {
  if (!task.conversationId) return undefined
  try {
    const heading = task.kind === 'research' ? `**Research report:** ${task.title}\n\n` : `**${task.title}**\n\n`
    return appendMessage(rc.db, {
      conversationId: task.conversationId,
      role: 'assistant',
      text: heading + out.text,
      citations: out.citations,
      artifacts: out.artifacts,
      steps: getTask(rc.db, task.id)?.steps,
      model: out.model,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: out.costUsd },
      status: out.incomplete ? 'error' : 'complete',
    })
  } catch (err) {
    console.warn('could not post task result to chat', errorMessage(err))
    return undefined
  }
}

export function cancelTask(db: Db, id: Id, now: number): boolean {
  const t = getTask(db, id)
  if (!t) throw notFound('Task')
  if (!ACTIVE.includes(t.status)) return false
  const c = active.get(id)
  if (c) c.abort(new Error('cancelled'))
  else updateTask(db, id, { status: 'cancelled', error: 'Cancelled', finishedAt: now }, now)
  return true
}

// ───────────── runners ─────────────

export const researchRunner: TaskRunner = async (ctx, task) => {
  const out = await runResearch(ctx, { question: task.prompt, depth: task.options.depth ?? 'standard', stream: true })
  return { text: out.text, citations: out.citations, costUsd: out.usage.costUsd, model: out.model }
}

export const agentRunner: TaskRunner = async (ctx, task) => {
  const assistant = task.assistantId ? getAssistant(ctx.db, task.assistantId) : undefined
  const r = await runAgent(
    { role: assistant ? 'custom' : 'operator', task: task.prompt, assistantId: assistant?.id, maxSteps: 16 },
    ctx,
    { stream: true, allowOrchestration: true, title: assistant ? `${assistant.emoji} ${assistant.name}` : 'Agent' },
  )
  if (r.stopped === 'error') throw new Error(r.text)
  return { text: r.text, citations: r.citations, artifacts: r.artifacts, costUsd: r.costUsd, model: r.model }
}

export function titleFor(prompt: string): string {
  const firstLine = prompt.trim().split('\n')[0] ?? ''
  return clip(firstLine.replace(/\s+/g, ' '), 80) || 'Task'
}

export function createAndStart(rc: RouteContext, body: TaskCreate): TaskRow {
  if (body.assistantId && !getAssistant(rc.db, body.assistantId)) throw badRequest('Unknown assistantId')
  const task = insertTask(
    rc.db,
    {
      kind: body.kind,
      title: titleFor(body.prompt),
      prompt: body.prompt,
      assistantId: body.assistantId,
      conversationId: body.conversationId,
      options: { depth: body.depth, notify: body.notify },
    },
    rc.now().getTime(),
  )
  startTask(rc, task, body.kind === 'research' ? researchRunner : agentRunner)
  return getTask(rc.db, task.id) as TaskRow
}

// ───────────── routes ─────────────

export const taskRoutes: Route[] = [
  {
    method: 'GET',
    path: '/v1/tasks',
    handler: handle((req, _p, ctx) => {
      const url = new URL(req.url)
      const now = ctx.now().getTime()
      reapInterrupted(ctx.db, now)
      const raw = url.searchParams.get('status')
      const status = raw
        ? raw
            .split(',')
            .map((s) => (s === 'active' ? ACTIVE : [s]))
            .flat()
            .filter((s): s is Status => STATUSES.includes(s as Status))
        : undefined
      const tasks = listTasks(ctx.db, { status, limit: intParam(url, 'limit', 50, 1, 200) }).map(publicTask)
      return json({ tasks })
    }),
  },
  {
    method: 'POST',
    path: '/v1/tasks',
    handler: handle(async (req, _p, ctx) => {
      const body = await readJson(req)
      const kind = oneOf(body, 'kind', ['research', 'agent'] as const, true) as TaskCreate['kind']
      const prompt = str(body, 'prompt', { required: true, max: 20_000 }) as string
      const depth = oneOf(body, 'depth', ['quick', 'standard', 'deep'] as const)
      const task = createAndStart(ctx, {
        kind,
        prompt,
        depth,
        assistantId: str(body, 'assistantId', { max: 100 }),
        conversationId: str(body, 'conversationId', { max: 100 }),
        notify: typeof body.notify === 'boolean' ? body.notify : undefined,
      })
      return json(publicTask(task), 201)
    }),
  },
  {
    method: 'GET',
    path: '/v1/tasks/:id',
    handler: handle((_req, p, ctx) => {
      reapInterrupted(ctx.db, ctx.now().getTime())
      const t = getTask(ctx.db, p.id ?? '')
      if (!t) throw notFound('Task')
      return json({ task: publicTask(t), runId: t.runId })
    }),
  },
  {
    method: 'GET',
    path: '/v1/tasks/:id/events',
    handler: handle((req, p, ctx) => {
      const t = getTask(ctx.db, p.id ?? '')
      if (!t) throw notFound('Task')
      if (!t.runId) throw badRequest('Task has not started yet')
      const after = Number(new URL(req.url).searchParams.get('after') ?? '')
      return ctx.sse(t.runId, Number.isFinite(after) && after > 0 ? after : undefined)
    }),
  },
  {
    method: 'POST',
    path: '/v1/tasks/:id/cancel',
    handler: handle((_req, p, ctx) => json({ ok: true, cancelled: cancelTask(ctx.db, p.id ?? '', ctx.now().getTime()) })),
  },
]
