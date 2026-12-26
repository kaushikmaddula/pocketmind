/**
 * Applies Brain stream events to one assistant turn. Pure, so it is shared by chat, tasks and the
 * interview, and replaying the same events after a resume always gives the same result.
 */
import type { Approval, Artifact, BrainEvent, DeviceAction, Effort, ErrorCode, Message, Step } from '@shared/protocol'
import type { StreamEvent } from './transport'

export interface Turn {
  runId?: string
  conversationId: string
  userMessageId?: string
  taskId?: string
  /** the assistant message being built */
  message: Message
  route?: { model: string; effort: Exclude<Effort, 'auto'>; reason: string }
  approvals: Approval[]
  deviceActions: DeviceAction[]
  title?: string
  memory?: { note: string; added: number; updated: number; removed: number }
  /** last applied sequence number (resume with `?after=`) */
  seq: number
  /** stream finished (done or error) */
  finished: boolean
  error?: { code: ErrorCode; message: string; retryable: boolean }
  startedAt: number
  /** when the first answer text arrived (for the "Thought for Ns" label) */
  firstTextAt?: number
}

export function newTurn(conversationId: string, messageId: string, now = Date.now()): Turn {
  return {
    conversationId,
    message: { id: messageId, conversationId, role: 'assistant', text: '', status: 'streaming', createdAt: now },
    approvals: [],
    deviceActions: [],
    seq: 0,
    finished: false,
    startedAt: now,
  }
}

function upsert<T extends { id: string }>(list: readonly T[] | undefined, item: T, keep?: (old: T, next: T) => boolean): T[] {
  const items = list ? [...list] : []
  const i = items.findIndex((x) => x.id === item.id)
  if (i === -1) items.push(item)
  else if (!keep || !keep(items[i]!, item)) items[i] = { ...items[i]!, ...item }
  return items
}

/** Apply one event (no sequence check). */
export function applyEvent(turn: Turn, event: BrainEvent, now = Date.now()): Turn {
  const m = turn.message
  switch (event.type) {
    case 'run':
      return {
        ...turn,
        runId: event.runId,
        conversationId: event.conversationId,
        userMessageId: event.userMessageId,
        taskId: event.taskId ?? turn.taskId,
        message: { ...m, id: event.assistantMessageId, conversationId: event.conversationId },
      }
    case 'route':
      return { ...turn, route: { model: event.model, effort: event.effort, reason: event.reason }, message: { ...m, model: event.model } }
    case 'text':
      return { ...turn, firstTextAt: turn.firstTextAt ?? now, message: { ...m, text: m.text + event.delta } }
    case 'replace':
      return { ...turn, firstTextAt: turn.firstTextAt ?? now, message: { ...m, text: event.text } }
    case 'reasoning':
      return { ...turn, message: { ...m, reasoning: (m.reasoning ?? '') + event.delta } }
    case 'step':
      return { ...turn, message: { ...m, steps: upsert<Step>(m.steps, event.step) } }
    case 'citations': {
      const seen = new Set((m.citations ?? []).map((c) => c.url))
      const added = event.citations.filter((c) => !seen.has(c.url) && seen.add(c.url))
      return { ...turn, message: { ...m, citations: [...(m.citations ?? []), ...added] } }
    }
    case 'artifact':
      return {
        ...turn,
        message: { ...m, artifacts: upsert<Artifact>(m.artifacts, event.artifact, (old, next) => old.version > next.version) },
      }
    case 'image':
      return { ...turn, message: { ...m, images: upsert(m.images, event.image) } }
    case 'approval':
      return { ...turn, approvals: upsert(turn.approvals, event.approval) }
    case 'device_action':
      return { ...turn, deviceActions: upsert(turn.deviceActions, event.action) }
    case 'memory':
      return {
        ...turn,
        memory: { note: event.note, added: event.added, updated: event.updated, removed: event.removed },
        message: { ...m, memoryNote: event.note },
      }
    case 'title':
      return { ...turn, title: event.title }
    case 'usage':
      return { ...turn, message: { ...m, usage: event.usage } }
    case 'done': {
      // the Brain's final message is canonical, but keep anything it left out that we already have
      const final = event.message
      return {
        ...turn,
        finished: true,
        message: {
          ...m,
          ...final,
          steps: final.steps ?? m.steps,
          citations: final.citations ?? m.citations,
          artifacts: final.artifacts ?? m.artifacts,
          images: final.images ?? m.images,
          reasoning: final.reasoning ?? m.reasoning,
          memoryNote: final.memoryNote ?? m.memoryNote,
          usage: final.usage ?? m.usage,
          status: final.status === 'streaming' ? 'complete' : final.status,
        },
      }
    }
    case 'error':
      return {
        ...turn,
        finished: true,
        error: { code: event.code, message: event.message, retryable: event.retryable },
        message: {
          ...m,
          status: event.code === 'cancelled' ? 'stopped' : 'error',
          error: { code: event.code, message: event.message },
        },
      }
    case 'ping':
      return turn
    default:
      return turn
  }
}

/** Apply a sequenced event; events at or before the last applied `seq` (replays after a resume) are skipped. */
export function applyStreamEvent(turn: Turn, { seq, event }: StreamEvent, now = Date.now()): Turn {
  if (seq > 0 && seq <= turn.seq) return turn
  const next = applyEvent(turn, event, now)
  return seq > 0 ? { ...next, seq } : next
}

/** Fold a list of events (used for task streams and tests). */
export function reduceEvents(turn: Turn, events: readonly StreamEvent[]): Turn {
  return events.reduce((t, e) => applyStreamEvent(t, e), turn)
}

/** Step tree for the trace view: top-level steps with their children (subagents' tools nest under them). */
export interface StepNode {
  step: Step
  children: StepNode[]
}

export function stepTree(steps: readonly Step[] | undefined): StepNode[] {
  if (!steps?.length) return []
  const nodes = new Map<string, StepNode>(steps.map((s) => [s.id, { step: s, children: [] }]))
  const roots: StepNode[] = []
  for (const s of steps) {
    const node = nodes.get(s.id)!
    const parent = s.parentId ? nodes.get(s.parentId) : undefined
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

/** One-line summary of a finished trace: "Searched 2 times · 3 agents · checked · 14s". */
export function traceSummary(steps: readonly Step[] | undefined): string {
  if (!steps?.length) return ''
  const tools = steps.filter((s) => s.kind === 'tool').length
  const agents = steps.filter((s) => s.kind === 'agent').length
  const checked = steps.some((s) => s.kind === 'check' && s.status === 'done')
  const start = Math.min(...steps.map((s) => s.startedAt))
  const end = Math.max(...steps.map((s) => s.endedAt ?? s.startedAt))
  const parts: string[] = []
  if (tools) parts.push(`${tools} ${tools === 1 ? 'tool' : 'tools'}`)
  if (agents) parts.push(`${agents} ${agents === 1 ? 'agent' : 'agents'}`)
  if (checked) parts.push('checked')
  const secs = Math.round((end - start) / 1000)
  if (secs > 0) parts.push(secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`)
  return parts.length ? parts.join(' · ') : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`
}
