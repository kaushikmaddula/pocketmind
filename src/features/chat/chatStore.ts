import { create } from 'zustand'
import { newId } from '@/lib/id'
import type { Citation, GeneratedImage } from '@/lib/types'

/** In-memory view of a reply while it streams (Dexie only gets throttled flushes). */
export interface LiveReply {
  messageId: string
  content: string
  reasoning: string
  images: GeneratedImage[]
  citations: Citation[]
  /** final values written; kept briefly so the row doesn't flash stale Dexie content */
  finished: boolean
  /** the request failed before any output and is being retried */
  retrying?: boolean
}

interface ChatStoreState {
  /** keyed by conversation id */
  live: Record<string, LiveReply>
  /** composer drafts keyed by conversation id ('new' for the new-chat screen) */
  drafts: Record<string, string>
  /** React key of the new-chat screen ("/") */
  newChatKey: string
  /** the chat last created from the new-chat screen keeps that screen's key, so "/" → "/c/:id" doesn't remount */
  adopted?: { conversationId: string; key: string }
}

export const useChatStore = create<ChatStoreState>()(() => ({ live: {}, drafts: {}, newChatKey: `new:${newId()}` }))

/** Stable ChatScreen key: the new-chat screen and the chat it just created share one. */
export function chatScreenKey(conversationId?: string): string {
  const { newChatKey, adopted } = useChatStore.getState()
  if (!conversationId) return newChatKey
  return adopted?.conversationId === conversationId ? adopted.key : conversationId
}

/** Call before navigating "/" → "/c/:id": hands the new-chat key to `conversationId`; "/" gets a fresh one. */
export function adoptNewChat(conversationId: string): void {
  useChatStore.setState((s) => ({ adopted: { conversationId, key: s.newChatKey }, newChatKey: `new:${newId()}` }))
}

export function setLive(conversationId: string, reply: LiveReply): void {
  useChatStore.setState((s) => ({ live: { ...s.live, [conversationId]: reply } }))
}

export function clearLive(conversationId: string, messageId: string): void {
  const current = useChatStore.getState().live[conversationId]
  if (!current || current.messageId !== messageId || !current.finished) return
  useChatStore.setState((s) => {
    const { [conversationId]: _removed, ...rest } = s.live
    return { live: rest }
  })
}

export function useLiveReply(conversationId: string, messageId: string): LiveReply | undefined {
  return useChatStore((s) => {
    const reply = s.live[conversationId]
    return reply?.messageId === messageId ? reply : undefined
  })
}

export function useIsStreaming(conversationId: string | undefined): boolean {
  return useChatStore((s) => {
    const reply = conversationId ? s.live[conversationId] : undefined
    return !!reply && !reply.finished
  })
}

/** How long each reply thought before answering (ms), measured this session; not persisted. */
const thoughtDurations = new Map<string, number>()

export function setThoughtDuration(messageId: string, ms: number): void {
  thoughtDurations.set(messageId, ms)
}

export function thoughtDuration(messageId: string): number | undefined {
  return thoughtDurations.get(messageId)
}

export function getDraft(key: string): string {
  return useChatStore.getState().drafts[key] ?? ''
}

export function setDraft(key: string, text: string): void {
  useChatStore.setState((s) => {
    if (text) return { drafts: { ...s.drafts, [key]: text } }
    const { [key]: _removed, ...rest } = s.drafts
    return { drafts: rest }
  })
}
