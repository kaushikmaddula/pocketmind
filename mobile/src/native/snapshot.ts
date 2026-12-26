/**
 * Turns Brain data (shared/protocol.ts types) into the small WidgetSnapshot the widgets read, and maps a research
 * Task to Live Activity state. Pure module (type-only imports) so it runs under `node --test`.
 */
import type { Approval, Briefing, Conversation, Task } from '../../../shared/protocol'
import type { ResearchActivityState, WidgetSnapshot } from './types'

export interface SnapshotInput {
  ownerName?: string
  briefing?: Briefing | null
  /** pending approvals (any order) */
  approvals?: Approval[]
  /** recent tasks (any status, any order) — only active ones are shown */
  tasks?: Task[]
  /** recent conversations (any order) */
  conversations?: Conversation[]
  quickPrompts?: string[]
  /** for tests */
  now?: number
}

const ACTIVE: Task['status'][] = ['queued', 'running', 'waiting']

export function emptySnapshot(): WidgetSnapshot {
  return { updatedAt: 0, pendingApprovals: 0, approvals: [], runningTasks: 0, tasks: [], recentChats: [], quickPrompts: [] }
}

/** Markdown → short plain text (same rules as Swift PMText.plain). */
export function plainText(markdown: string, limit = 600): string {
  let text = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '• ')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text.length > limit) text = text.slice(0, limit).trimEnd() + '…'
  return text
}

/** Label for the step a task is on: the running step, else the latest one. */
export function currentStep(task: Pick<Task, 'steps'>): string | undefined {
  const steps = task.steps ?? []
  const running = [...steps].reverse().find((step) => step.status === 'running' || step.status === 'waiting')
  return (running ?? steps[steps.length - 1])?.title
}

/** Rough progress for tasks: finished steps / all steps, capped below 1 until the task is done. */
export function taskProgress(task: Pick<Task, 'steps' | 'status'>): number | undefined {
  if (task.status === 'done') return 1
  const steps = (task.steps ?? []).filter((step) => !step.parentId)
  if (steps.length < 2) return undefined
  const finished = steps.filter((step) => step.status === 'done' || step.status === 'skipped').length
  return Math.min(0.95, finished / steps.length)
}

export function buildWidgetSnapshot(input: SnapshotInput): WidgetSnapshot {
  const approvals = (input.approvals ?? [])
    .filter((approval) => approval.status === 'pending')
    .sort((a, b) => b.createdAt - a.createdAt)
  const active = (input.tasks ?? [])
    .filter((task) => ACTIVE.includes(task.status))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const chats = (input.conversations ?? [])
    .filter((conversation) => !conversation.archived && !conversation.incognito)
    .sort((a, b) => b.updatedAt - a.updatedAt)

  return {
    updatedAt: input.now ?? Date.now(),
    ownerName: input.ownerName,
    briefing: input.briefing
      ? { id: input.briefing.id, date: input.briefing.date, summary: plainText(input.briefing.markdown, 900), createdAt: input.briefing.createdAt }
      : undefined,
    pendingApprovals: approvals.length,
    approvals: approvals.slice(0, 3).map(({ id, title, tool, risk }) => ({ id, title, tool, risk })),
    runningTasks: active.length,
    tasks: active.slice(0, 3).map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      step: currentStep(task),
      progress: taskProgress(task),
    })),
    recentChats: chats.slice(0, 4).map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
    quickPrompts: (input.quickPrompts ?? []).filter(Boolean).slice(0, 3),
  }
}

/** Live Activity state for a research task. */
export function activityStateFromTask(task: Pick<Task, 'status' | 'steps' | 'error' | 'result'>): ResearchActivityState {
  const status: ResearchActivityState['status'] =
    task.status === 'done' ? 'done' : task.status === 'error' || task.status === 'cancelled' ? 'error' : task.status === 'waiting' ? 'waiting' : 'running'
  const step =
    status === 'done' ? 'Report ready' : status === 'error' ? (task.error ? plainText(task.error, 80) : 'Stopped') : currentStep(task) ?? 'Starting'
  return {
    step,
    progress: taskProgress(task),
    status,
    detail: status === 'done' && task.result ? plainText(task.result, 120) : status === 'waiting' ? 'Waiting for your approval' : undefined,
  }
}
