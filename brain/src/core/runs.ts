/**
 * Run engine: every BrainEvent of a run is persisted with a seq, so `GET /v1/runs/:id/events?after=` can replay what a
 * client missed and then tail live. Generation never depends on a connected client: the run owns its own
 * AbortController and keeps going when iOS backgrounds the app and the SSE connection drops.
 *
 * Text/reasoning deltas are coalesced (~100 ms) before they get a seq, which keeps SQLite writes per answer small
 * while the stream still feels live.
 */
import { recordEvent } from './diagnostic-log'
import type { BrainEvent, Id } from '../../../shared/protocol'
import type { Db } from '../contracts'
import { json, notFound, errorResponse } from './util'

const COALESCE_MS = 100
const PING_MS = 15_000
const encoder = new TextEncoder()

export type RunKind = 'chat' | 'task' | 'background'
export type RunStatus = 'running' | 'done' | 'error' | 'stopped'

interface Listener {
  send(seq: number, data: string): void
  close(): void
}

interface LiveRun {
  id: Id
  kind: RunKind
  controller: AbortController
  seq: number
  listeners: Set<Listener>
  open: boolean
  pendingType?: 'text' | 'reasoning'
  pending: string
  flushTimer?: ReturnType<typeof setTimeout>
}

export interface RunRow {
  id: Id
  kind: RunKind
  status: RunStatus
  conversation_id: Id | null
  task_id: Id | null
  user_message_id: Id | null
  assistant_message_id: Id | null
  client_request_id: string | null
  cost_usd: number
  created_at: number
}

export class RunHub {
  private readonly live = new Map<Id, LiveRun>()

  constructor(private readonly db: Db) {}

  create(init: {
    id: Id
    kind: RunKind
    conversationId?: Id
    taskId?: Id
    userMessageId?: Id
    assistantMessageId?: Id
    clientRequestId?: string
  }): AbortSignal {
    const now = Date.now()
    this.db.run(
      `INSERT INTO runs (id, kind, status, conversation_id, task_id, user_message_id, assistant_message_id, client_request_id, created_at, updated_at)
       VALUES (?, ?, 'running', ?, ?, ?, ?, ?, ?, ?)`,
      init.id,
      init.kind,
      init.conversationId ?? null,
      init.taskId ?? null,
      init.userMessageId ?? null,
      init.assistantMessageId ?? null,
      init.clientRequestId ?? null,
      now,
      now,
    )
    const controller = new AbortController()
    this.live.set(init.id, { id: init.id, kind: init.kind, controller, seq: 0, listeners: new Set(), open: true, pending: '' })
    return controller.signal
  }

  get(id: Id): RunRow | undefined {
    return this.db.one<RunRow>('SELECT * FROM runs WHERE id = ?', id)
  }

  byClientRequest(clientRequestId: string): RunRow | undefined {
    return this.db.one<RunRow>('SELECT * FROM runs WHERE client_request_id = ?', clientRequestId)
  }

  isLive(id: Id): boolean {
    return this.live.get(id)?.open ?? false
  }

  signal(id: Id): AbortSignal | undefined {
    return this.live.get(id)?.controller.signal
  }

  emit(runId: Id, event: BrainEvent): void {
    recordEvent(this.db, runId, event)
    const run = this.live.get(runId)
    if (!run || !run.open) {
      // Late event for a finished run (e.g. a slow background hook): still persist it for replay.
      const seq = (this.db.one<{ s: number | null }>('SELECT MAX(seq) AS s FROM run_events WHERE run_id = ?', runId)?.s ?? 0) + 1
      this.db.run('INSERT INTO run_events (run_id, seq, data) VALUES (?, ?, ?)', runId, seq, JSON.stringify(event))
      return
    }
    if (event.type === 'text' || event.type === 'reasoning') {
      if (run.pendingType && run.pendingType !== event.type) this.flush(run)
      run.pendingType = event.type
      run.pending += event.delta
      run.flushTimer ??= setTimeout(() => this.flush(run), COALESCE_MS)
      return
    }
    this.flush(run)
    this.write(run, event)
    if (run.kind !== 'chat' && (event.type === 'done' || event.type === 'error')) queueMicrotask(() => this.finish(runId))
  }

  /** Writes buffered deltas now (also called before every non-delta event to keep order). */
  flush(run: LiveRun): void {
    clearTimeout(run.flushTimer ?? null)
    run.flushTimer = undefined
    if (!run.pendingType || !run.pending) {
      run.pendingType = undefined
      return
    }
    const event: BrainEvent = { type: run.pendingType, delta: run.pending }
    run.pendingType = undefined
    run.pending = ''
    this.write(run, event)
  }

  private write(run: LiveRun, event: BrainEvent): void {
    const seq = ++run.seq
    const data = JSON.stringify(event)
    this.db.run('INSERT INTO run_events (run_id, seq, data) VALUES (?, ?, ?)', run.id, seq, data)
    for (const l of run.listeners) l.send(seq, data)
  }

  setStatus(runId: Id, status: RunStatus): void {
    const run = this.live.get(runId)
    this.db.run('UPDATE runs SET status = ?, last_seq = ?, updated_at = ? WHERE id = ?', status, run?.seq ?? 0, Date.now(), runId)
  }

  /** Closes the run's streams. Status 'running' runs become 'done'. */
  finish(runId: Id, status?: RunStatus): void {
    const run = this.live.get(runId)
    if (run) {
      this.flush(run)
      run.open = false
      for (const l of run.listeners) l.close()
      run.listeners.clear()
      this.live.delete(runId)
    }
    const row = this.get(runId)
    if (row && (status || row.status === 'running')) this.setStatus(runId, status ?? 'done')
  }

  stop(runId: Id): boolean {
    const run = this.live.get(runId)
    if (!run?.open) return false
    if (!run.controller.signal.aborted) run.controller.abort(new DOMException('Stopped by the owner', 'AbortError'))
    return true
  }

  /** Every events row of a run, in order (used to rebuild an interrupted answer). */
  events(runId: Id): BrainEvent[] {
    return this.db
      .all<{ data: string }>('SELECT data FROM run_events WHERE run_id = ? ORDER BY seq', runId)
      .map((r) => JSON.parse(r.data) as BrainEvent)
  }

  /** Runs marked running in SQLite that have no live process (the DO restarted mid-answer). */
  orphans(): RunRow[] {
    return this.db.all<RunRow>("SELECT * FROM runs WHERE status = 'running'").filter((r) => !this.live.has(r.id))
  }

  /** Called after a restart to continue numbering an orphan's events. */
  adopt(runId: Id, kind: RunKind): void {
    const seq = this.db.one<{ s: number | null }>('SELECT MAX(seq) AS s FROM run_events WHERE run_id = ?', runId)?.s ?? 0
    this.live.set(runId, { id: runId, kind, controller: new AbortController(), seq, listeners: new Set(), open: true, pending: '' })
  }

  /** SSE: replay events after `after`, then tail live until the run finishes. Client disconnects never stop the run. */
  sse(runId: Id, after = 0): Response {
    const row = this.get(runId)
    if (!row) return errorResponse(notFound('Run'))
    const hub = this
    let listener: Listener | undefined
    let ping: ReturnType<typeof setInterval> | undefined
    const cleanup = () => {
      clearInterval(ping ?? null)
      const run = hub.live.get(runId)
      if (listener) run?.listeners.delete(listener)
    }
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let lastSent = Math.max(0, after)
        let closed = false
        const enqueue = (text: string) => {
          if (closed) return
          try {
            controller.enqueue(encoder.encode(text))
          } catch {
            closed = true
            cleanup()
          }
        }
        const close = () => {
          if (closed) return
          closed = true
          cleanup()
          try {
            controller.close()
          } catch {
            // already closed by the client
          }
        }
        listener = {
          send(seq, data) {
            if (seq <= lastSent) return
            lastSent = seq
            enqueue(`id: ${seq}\ndata: ${data}\n\n`)
          },
          close,
        }
        // Synchronous from here: no event can slip between the replay query and subscribing.
        const run = hub.live.get(runId)
        if (run?.open) run.listeners.add(listener)
        for (const r of hub.db.all<{ seq: number; data: string }>(
          'SELECT seq, data FROM run_events WHERE run_id = ? AND seq > ? ORDER BY seq',
          runId,
          lastSent,
        )) {
          listener.send(r.seq, r.data)
        }
        if (!run?.open) return close()
        ping = setInterval(() => enqueue(`data: {"type":"ping"}\n\n`), PING_MS)
      },
      cancel() {
        cleanup()
      },
    })
    return new Response(body, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
        'X-Run-Id': runId,
      },
    })
  }

  /** for /v1/runs/:id (status JSON) */
  describe(runId: Id): Response {
    const row = this.get(runId)
    if (!row) return errorResponse(notFound('Run'))
    return json({
      id: row.id,
      kind: row.kind,
      status: row.status,
      conversationId: row.conversation_id ?? undefined,
      taskId: row.task_id ?? undefined,
      userMessageId: row.user_message_id ?? undefined,
      assistantMessageId: row.assistant_message_id ?? undefined,
      costUsd: row.cost_usd,
      createdAt: row.created_at,
      live: this.isLive(runId),
    })
  }
}
