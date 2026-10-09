import { formatCost, formatTokens } from '@/lib/format'
import type { Message, Usage } from '@/lib/types'

export function totalTokens(usage: Usage | undefined): number | undefined {
  if (!usage || (usage.inputTokens === undefined && usage.outputTokens === undefined)) return undefined
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
}

export interface ChatTotals {
  tokens: number
  costUsd: number
  /** at least one message reported a cost */
  hasCost: boolean
}

export function chatTotals(messages: Pick<Message, 'usage'>[]): ChatTotals {
  let tokens = 0
  let costUsd = 0
  let hasCost = false
  for (const m of messages) {
    tokens += totalTokens(m.usage) ?? 0
    if (m.usage?.costUsd !== undefined) {
      costUsd += m.usage.costUsd
      hasCost = true
    }
  }
  return { tokens, costUsd, hasCost }
}

/** "GPT-4o · $0.0012 · 1.2k tokens" */
export function metaLine(modelLabel: string, usage: Usage | undefined, stopped = false): string {
  const tokens = totalTokens(usage)
  return [modelLabel, formatCost(usage?.costUsd), tokens ? `${formatTokens(tokens)} tokens` : '', stopped ? 'Stopped' : '']
    .filter(Boolean)
    .join(' · ')
}

function sameIds(a: { id: string }[] | undefined, b: { id: string }[] | undefined): boolean {
  if (a === b) return true
  if ((a?.length ?? 0) !== (b?.length ?? 0)) return false
  return (a ?? []).every((x, i) => x.id === b?.[i]?.id)
}

function sameUsage(a: Usage | undefined, b: Usage | undefined): boolean {
  return (
    a === b ||
    (a?.inputTokens === b?.inputTokens &&
      a?.outputTokens === b?.outputTokens &&
      a?.reasoningTokens === b?.reasoningTokens &&
      a?.costUsd === b?.costUsd)
  )
}

/** Value equality for rendering. useLiveQuery hands back fresh objects on every change. */
export function sameMessage(a: Message, b: Message): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.status === b.status &&
      a.content === b.content &&
      a.reasoning === b.reasoning &&
      a.modelKey === b.modelKey &&
      a.error === b.error &&
      a.errorCode === b.errorCode &&
      a.memoryUpdated === b.memoryUpdated &&
      sameIds(a.images, b.images) &&
      sameIds(a.attachments, b.attachments) &&
      sameUsage(a.usage, b.usage))
  )
}

/** memo() comparator: `message` by value, everything else by identity. */
export function rowPropsEqual<P extends { message: Message }>(prev: P, next: P): boolean {
  for (const key of Object.keys(next) as (keyof P)[]) {
    if (key === 'message') {
      if (!sameMessage(prev.message, next.message)) return false
    } else if (!Object.is(prev[key], next[key])) return false
  }
  return Object.keys(prev).length === Object.keys(next).length
}
