/**
 * React Query keys + hooks for Brain resources. Chats are mirrored into the SQLite cache so the list
 * and every opened conversation still show when offline.
 */
import type { Conversation, Message } from '@shared/protocol'
import { QueryClient, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { getCache } from '@/cache/db'
import { getClient } from '@/state/connection'
import { toBrainError } from './errors'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, err) => {
        const e = toBrainError(err)
        if (e.code === 'unauthorized' || e.code === 'not_found' || e.code === 'bad_request') return false
        return count < 2
      },
    },
  },
})

export const queryKeys = {
  conversations: ['conversations'] as const,
  conversation: (id: string) => ['conversation', id] as const,
  search: (q: string) => ['search', q] as const,
  models: ['models'] as const,
  memories: (q = '') => (q ? (['memories', q] as const) : (['memories'] as const)),
  profile: ['profile'] as const,
  style: ['style'] as const,
  settings: ['settings'] as const,
  assistants: ['assistants'] as const,
  projects: ['projects'] as const,
  library: (projectId?: string) => (projectId ? (['library', projectId] as const) : (['library'] as const)),
  tasks: ['tasks'] as const,
  task: (id: string) => ['task', id] as const,
  approvals: ['approvals'] as const,
  deviceActions: ['device-actions'] as const,
  schedules: ['schedules'] as const,
  connectors: ['connectors'] as const,
  usage: (days: number) => ['usage', days] as const,
  briefing: ['briefing'] as const,
}

export interface OfflineResult<T> {
  data: T | undefined
  /** showing cached data because the Brain couldn't be reached */
  fromCache: boolean
  query: UseQueryResult<T>
}

/** A query whose last good value is kept in SQLite and shown while loading or offline. */
function useOfflineQuery<T>(key: readonly unknown[], fetch: () => Promise<T>, read: () => Promise<T | null>, write: (data: T) => Promise<void>, enabled = true): OfflineResult<T> {
  const query = useQuery({
    queryKey: key,
    enabled,
    networkMode: 'offlineFirst',
    queryFn: async () => {
      const data = await fetch()
      void write(data).catch(() => {})
      return data
    },
  })
  const keyString = JSON.stringify(key)
  // remembered with its key, so a value read for another chat is never shown
  const [cachedEntry, setCached] = useState<{ key: string; value: T } | undefined>(undefined)
  useEffect(() => {
    let alive = true
    read()
      .then((value) => alive && value != null && setCached({ key: keyString, value }))
      .catch(() => {})
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyString])
  const cached = cachedEntry?.key === keyString ? cachedEntry.value : undefined
  const data = query.data ?? cached
  return { data, fromCache: query.data === undefined && cached !== undefined, query }
}

export function useConversations(): OfflineResult<Conversation[]> {
  return useOfflineQuery(
    queryKeys.conversations,
    async () => {
      const client = getClient()
      const items: Conversation[] = []
      let cursor: string | undefined
      // the list is small for a single owner; follow cursors up to a sane cap
      for (let i = 0; i < 10; i++) {
        const page = await client.conversations({ cursor })
        items.push(...page.items)
        cursor = page.nextCursor
        if (!cursor) break
      }
      return items
    },
    async () => {
      const list = await getCache().listConversations()
      return list.length ? list : null
    },
    (list) => getCache().saveConversations(list, { prune: true }),
  )
}

export interface ConversationData {
  conversation: Conversation
  messages: Message[]
}

export function useConversation(id: string | undefined): OfflineResult<ConversationData> {
  const enabled = !!id && id !== 'new' && !id.startsWith('local-')
  return useOfflineQuery(
    queryKeys.conversation(id ?? 'none'),
    () => getClient().conversation(id!),
    async () => {
      if (!id) return null
      const [conversation, messages] = await Promise.all([getCache().getConversation(id), getCache().getMessages(id)])
      return conversation ? { conversation, messages } : null
    },
    async (data) => {
      await getCache().saveConversation(data.conversation)
      await getCache().saveMessages(data.conversation.id, data.messages, { replace: true })
    },
    enabled,
  )
}

/** Apply a conversation patch locally (optimistic) and on the Brain. */
export function usePatchConversation() {
  const qc = useQueryClient()
  return async (id: string, patch: Partial<Conversation>) => {
    const prevList = qc.getQueryData<Conversation[]>(queryKeys.conversations)
    qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) => list?.map((c) => (c.id === id ? { ...c, ...patch } : c)))
    qc.setQueryData<ConversationData>(queryKeys.conversation(id), (d) => (d ? { ...d, conversation: { ...d.conversation, ...patch } } : d))
    try {
      const updated = await getClient().updateConversation(id, patch)
      await getCache().saveConversation(updated)
      void qc.invalidateQueries({ queryKey: queryKeys.conversations })
      return updated
    } catch (err) {
      qc.setQueryData(queryKeys.conversations, prevList)
      void qc.invalidateQueries({ queryKey: queryKeys.conversation(id) })
      throw err
    }
  }
}

export function useDeleteConversation() {
  const qc = useQueryClient()
  return async (id: string) => {
    await getClient().deleteConversation(id)
    await getCache().deleteConversation(id)
    qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) => list?.filter((c) => c.id !== id))
    qc.removeQueries({ queryKey: queryKeys.conversation(id) })
  }
}

/** Simple wrappers so every screen uses the same keys. */
export function useModels() {
  return useQuery({ queryKey: queryKeys.models, queryFn: async () => (await getClient().models()).models, staleTime: 10 * 60_000 })
}

export function useBrainSettings() {
  return useQuery({ queryKey: queryKeys.settings, queryFn: () => getClient().settings() })
}

export function useAssistants() {
  return useQuery({ queryKey: queryKeys.assistants, queryFn: async () => (await getClient().assistants()).assistants })
}

export function useProjects() {
  return useQuery({ queryKey: queryKeys.projects, queryFn: async () => (await getClient().projects()).projects })
}
