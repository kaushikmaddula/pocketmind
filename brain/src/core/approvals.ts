/**
 * Approvals and device actions. A request is a SQLite row first (so it shows in /v1/approvals even after the client
 * disconnected), then an in-memory waiter that the decision route resolves. The wait keeps the DO alive.
 */
import type { Approval, ApprovalDecision, DeviceAction, DeviceActionKind, DeviceActionResult, Id } from '../../../shared/protocol'
import type { ApprovalRequest, Db } from '../contracts'
import { newId } from './ids'
import { badRequest, fromJson, isObj, notFound, toJson } from './util'

/** How long a run waits for the owner before the approval expires. */
export const APPROVAL_TIMEOUT_MS = 30 * 60 * 1000
/** How long a run waits for the phone to report a device action before moving on with 'pending'. */
export const DEVICE_ACTION_WAIT_MS = 3 * 60 * 1000

const DEVICE_KINDS: DeviceActionKind[] = ['reminder', 'calendar_event', 'open_url', 'run_shortcut', 'whatsapp', 'sms', 'call', 'email_compose', 'copy', 'share', 'alarm']

type Row = Record<string, string | number | null>

export function rowToApproval(r: Row): Approval {
  const a: Approval = {
    id: r.id as string,
    tool: r.tool as string,
    title: r.title as string,
    preview: r.preview as string,
    risk: r.risk as Approval['risk'],
    status: r.status as Approval['status'],
    createdAt: r.created_at as number,
  }
  if (r.task_id) a.taskId = r.task_id as string
  if (r.conversation_id) a.conversationId = r.conversation_id as string
  const editable = fromJson<Record<string, string>>(r.editable)
  if (editable) a.editable = editable
  if (r.result) a.result = r.result as string
  if (r.decided_at) a.decidedAt = r.decided_at as number
  return a
}

export function rowToDeviceAction(r: Row): DeviceAction {
  const a: DeviceAction = {
    id: r.id as string,
    kind: r.kind as DeviceActionKind,
    title: r.title as string,
    params: fromJson<DeviceAction['params']>(r.params) ?? {},
    status: r.status as DeviceAction['status'],
    createdAt: r.created_at as number,
  }
  if (r.conversation_id) a.conversationId = r.conversation_id as string
  if (r.task_id) a.taskId = r.task_id as string
  return a
}

interface ApprovalOutcome {
  approved: boolean
  edits?: Record<string, string>
}

export class ApprovalDesk {
  private readonly approvalWaiters = new Map<Id, (o: ApprovalOutcome) => void>()
  private readonly actionWaiters = new Map<Id, (r: DeviceActionResult) => void>()

  constructor(private readonly db: Db) {}

  get(id: Id): Approval | undefined {
    const r = this.db.one<Row>('SELECT * FROM approvals WHERE id = ?', id)
    return r ? rowToApproval(r) : undefined
  }

  list(status?: string): Approval[] {
    const rows = status
      ? this.db.all<Row>('SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC LIMIT 200', status)
      : this.db.all<Row>('SELECT * FROM approvals ORDER BY created_at DESC LIMIT 200')
    return rows.map(rowToApproval)
  }

  create(req: ApprovalRequest, meta: { runId?: Id; taskId?: Id; conversationId?: Id }, status: 'pending' | 'approved' = 'pending'): Approval {
    const id = newId()
    const now = Date.now()
    this.db.run(
      `INSERT INTO approvals (id, run_id, task_id, conversation_id, tool, title, preview, risk, editable, status, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      meta.runId ?? null,
      meta.taskId ?? null,
      meta.conversationId ?? null,
      req.tool,
      req.title.slice(0, 300),
      req.preview.slice(0, 20_000),
      req.risk,
      toJson(req.editable),
      status,
      now,
      status === 'approved' ? now : null,
    )
    return this.get(id)!
  }

  /** Resolves when decided, the signal aborts, or the timeout passes (then the approval is 'expired'). */
  wait(id: Id, signal: AbortSignal, timeoutMs = APPROVAL_TIMEOUT_MS): Promise<ApprovalOutcome> {
    const current = this.get(id)
    if (current && current.status !== 'pending') {
      return Promise.resolve({ approved: current.status === 'approved', edits: this.edits(id) })
    }
    return new Promise((resolve) => {
      // Each pending timer only holds the DO in memory for 15 minutes, so re-arm a short one while waiting.
      let beat: ReturnType<typeof setTimeout> | undefined
      const pulse = () => {
        beat = setTimeout(pulse, 60_000)
      }
      pulse()
      const finish = (o: ApprovalOutcome) => {
        clearTimeout(timer ?? null)
        clearTimeout(beat ?? null)
        signal.removeEventListener('abort', onAbort)
        this.approvalWaiters.delete(id)
        resolve(o)
      }
      const expire = () => {
        this.db.run("UPDATE approvals SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'", Date.now(), id)
        finish({ approved: false })
      }
      const onAbort = () => expire()
      const timer = setTimeout(expire, timeoutMs)
      signal.addEventListener('abort', onAbort, { once: true })
      this.approvalWaiters.set(id, finish)
    })
  }

  private edits(id: Id): Record<string, string> | undefined {
    return fromJson<Record<string, string>>(this.db.one<Row>('SELECT edits FROM approvals WHERE id = ?', id)?.edits)
  }

  /** POST /v1/approvals/:id. Returns the updated approval and whether `always` was asked. */
  decide(id: Id, body: unknown): { approval: Approval; always: boolean } {
    if (!isObj(body) || (body.decision !== 'approve' && body.decision !== 'reject')) throw badRequest('decision must be approve or reject')
    const d = body as unknown as ApprovalDecision
    const current = this.get(id)
    if (!current) throw notFound('Approval')
    if (current.status !== 'pending') throw badRequest(`This approval is already ${current.status}`)
    let edits: Record<string, string> | undefined
    if (d.edits !== undefined) {
      if (!isObj(d.edits) || Object.values(d.edits).some((v) => typeof v !== 'string')) throw badRequest('edits must map field names to strings')
      // Only fields the tool marked editable may change.
      const allowed = new Set(Object.keys(current.editable ?? {}))
      edits = Object.fromEntries(Object.entries(d.edits as Record<string, string>).filter(([k]) => allowed.has(k)))
    }
    const status = d.decision === 'approve' ? 'approved' : 'rejected'
    // A decision for an approval whose run is gone (Brain restarted) can't be acted on any more.
    const waiter = this.approvalWaiters.get(id)
    const finalStatus = waiter ? status : 'expired'
    this.db.run('UPDATE approvals SET status = ?, edits = ?, decided_at = ? WHERE id = ?', finalStatus, toJson(edits), Date.now(), id)
    waiter?.({ approved: finalStatus === 'approved', edits })
    return { approval: this.get(id)!, always: d.always === true && d.decision === 'approve' }
  }

  complete(id: Id, ok: boolean, result: string): Approval | undefined {
    this.db.run('UPDATE approvals SET status = ?, result = ? WHERE id = ?', ok ? 'done' : 'failed', result.slice(0, 4000), id)
    return this.get(id)
  }

  /** After a restart no run is waiting: pending approvals can never be acted on. */
  expireOrphans(): number {
    return this.db.run("UPDATE approvals SET status = 'expired', decided_at = ? WHERE status = 'pending'", Date.now()).rowsWritten
  }

  // ───────────── device actions ─────────────

  getAction(id: Id): DeviceAction | undefined {
    const r = this.db.one<Row>('SELECT * FROM device_actions WHERE id = ?', id)
    return r ? rowToDeviceAction(r) : undefined
  }

  listActions(status?: string): DeviceAction[] {
    const rows = status
      ? this.db.all<Row>('SELECT * FROM device_actions WHERE status = ? ORDER BY created_at DESC LIMIT 200', status)
      : this.db.all<Row>('SELECT * FROM device_actions ORDER BY created_at DESC LIMIT 200')
    return rows.map(rowToDeviceAction)
  }

  createAction(kind: DeviceActionKind, title: string, params: DeviceAction['params'], meta: { runId?: Id; taskId?: Id; conversationId?: Id }): DeviceAction {
    if (!DEVICE_KINDS.includes(kind)) throw badRequest(`Unknown device action ${kind}`)
    const id = newId()
    const now = Date.now()
    this.db.run(
      `INSERT INTO device_actions (id, run_id, kind, title, params, conversation_id, task_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id,
      meta.runId ?? null,
      kind,
      title.slice(0, 300),
      JSON.stringify(params ?? {}),
      meta.conversationId ?? null,
      meta.taskId ?? null,
      now,
      now,
    )
    return this.getAction(id)!
  }

  waitAction(id: Id, signal: AbortSignal, timeoutMs = DEVICE_ACTION_WAIT_MS): Promise<DeviceActionResult | { status: 'pending' }> {
    return new Promise((resolve) => {
      const finish = (r: DeviceActionResult | { status: 'pending' }) => {
        clearTimeout(timer ?? null)
        signal.removeEventListener('abort', onAbort)
        this.actionWaiters.delete(id)
        resolve(r)
      }
      const onAbort = () => finish({ status: 'pending' })
      const timer = setTimeout(() => finish({ status: 'pending' }), timeoutMs)
      signal.addEventListener('abort', onAbort, { once: true })
      this.actionWaiters.set(id, finish)
    })
  }

  reportAction(id: Id, body: unknown): DeviceAction {
    if (!isObj(body) || !['done', 'failed', 'dismissed'].includes(String(body.status))) throw badRequest('status must be done, failed or dismissed')
    const result: DeviceActionResult = { status: body.status as DeviceActionResult['status'] }
    if (typeof body.detail === 'string') result.detail = body.detail.slice(0, 2000)
    if (!this.getAction(id)) throw notFound('Device action')
    this.db.run('UPDATE device_actions SET status = ?, detail = ?, updated_at = ? WHERE id = ?', result.status, result.detail ?? null, Date.now(), id)
    this.actionWaiters.get(id)?.(result)
    return this.getAction(id)!
  }
}
