/**
 * Live chat turns: sending, streaming, stopping, resuming and the offline outbox.
 *
 * One live entry per conversation. A new chat starts under a `local-…` key; when the Brain's `run`
 * event names the real conversation the entry moves there and `aliases` records the move, so the chat
 * screen can swap its route param without losing anything.
 *
 * Streams break when iOS suspends the app; on return to the foreground every unfinished run is resumed
 * from its last sequence number (`/runs/:id/events?after=`), and the reducer skips replayed events.
 */
import type { Attachment, ChatOptions, ChatRequest, Conversation, Message } from '@shared/protocol'
import * as Haptics from 'expo-haptics'
import { AppState } from 'react-native'
import { create } from 'zustand'
import { BrainError, errorCopy, toBrainError } from '@/api/errors'
import { type ConversationData, queryClient, queryKeys } from '@/api/queries'
import { applyStreamEvent, newTurn, type Turn } from '@/api/reducer'
import type { StreamEvent, UploadFile } from '@/api/transport'
import { getCache, type QueuedSend } from '@/cache/db'
import { FLASH_MODEL } from '@/features/models/flash'
import { useDeviceActions } from '@/features/device-actions/store'
import { saveExtras } from './message-extras'
import { logDiagnostic } from '@/lib/diagnostics'
import { newId } from '@/lib/id'
import { useConnection } from '@/state/connection'
import { useNetwork } from '@/state/network'

export type LivePhase = 'queued' | 'uploading' | 'sending' | 'streaming' | 'reconnecting' | 'done' | 'failed'

export interface LiveEntry {
  key: string
  turn: Turn
  /** optimistic user bubble (absent for regenerate) */
  userMessage?: Message
  request: ChatRequest
  files: UploadFile[]
  phase: LivePhase
  error?: string
  /** attachments already uploaded for this send (so a retry doesn't re-upload) */
  uploadedIds?: string[]
}

export interface SendInput {
  /** conversation key: a real id, a `local-…` id, or undefined for a brand-new chat */
  key?: string
  text: string
  files?: UploadFile[]
  options?: ChatOptions
  editMessageId?: string
  regenerateMessageId?: string
}

interface RuntimeState {
  live: Record<string, LiveEntry>
  aliases: Record<string, string>
  send(input: SendInput): Promise<string>
  stop(key: string): Promise<void>
  retry(key: string): Promise<void>
  discard(key: string): Promise<void>
  resumeAll(): void
  flushOutbox(): Promise<void>
  loadOutbox(): Promise<void>
  reset(): void
}

const controllers = new Map<string, AbortController>()
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingEvents = new Map<string, StreamEvent[]>()
let flushScheduled = false

/** Waits until the events batched for this frame have been applied. */
async function nextFrame(): Promise<void> {
  await new Promise((r) => requestAnimationFrame(() => r(undefined)))
  await new Promise((r) => setTimeout(r, 0))
}

export const isLocalKey = (key: string | undefined) => !!key && (key === 'new' || key.startsWith('local-'))

function client() {
  const c = useConnection.getState().client
  if (!c) throw new BrainError('unauthorized', 'Not paired with a Brain')
  return c
}

export const useChatRuntime = create<RuntimeState>((set, get) => {
  const patch = (key: string, update: Partial<LiveEntry> | ((e: LiveEntry) => Partial<LiveEntry>)) => {
    set((s) => {
      const entry = s.live[key]
      if (!entry) return s
      const next = typeof update === 'function' ? update(entry) : update
      return { live: { ...s.live, [key]: { ...entry, ...next } } }
    })
  }

  /** Moves an entry from a local key to the Brain's conversation id. */
  const adopt = (from: string, to: string) => {
    if (from === to) return
    set((s) => {
      const entry = s.live[from]
      if (!entry) return s
      const live = { ...s.live }
      delete live[from]
      live[to] = { ...entry, key: to, request: { ...entry.request, conversationId: to } }
      return { live, aliases: { ...s.aliases, [from]: to } }
    })
    const c = controllers.get(from)
    if (c) {
      controllers.delete(from)
      controllers.set(to, c)
    }
    void getCache().renameConversation(from, to).catch(() => {})
  }

  /** Batch stream events per animation frame so fast token streams don't re-render per token. */
  const enqueueEvent = (key: () => string, e: StreamEvent) => {
    const k = key()
    const list = pendingEvents.get(k) ?? []
    list.push(e)
    pendingEvents.set(k, list)
    if (flushScheduled) return
    flushScheduled = true
    requestAnimationFrame(() => {
      flushScheduled = false
      const batches = [...pendingEvents.entries()]
      pendingEvents.clear()
      set((s) => {
        const live = { ...s.live }
        for (const [k2, events] of batches) {
          const entry = live[k2]
          if (!entry) continue
          let turn = entry.turn
          for (const ev of events) turn = applyStreamEvent(turn, ev)
          live[k2] = { ...entry, turn, phase: turn.finished ? (turn.message.status === 'error' ? 'failed' : 'done') : 'streaming' }
        }
        return { live }
      })
    })
  }

  /** `late` is the second pass when the stream closes: it only picks up the title and memory note. */
  const onFinished = async (key: string, late = false) => {
    const entry = get().live[key]
    if (!entry) return
    const { turn } = entry
    if (!late) logDiagnostic(turn.message.status === 'error' ? 'chat_failed' : 'chat_finish')
    const conversationId = turn.conversationId
    const cache = getCache()
    const toSave: Message[] = []
    if (entry.userMessage) toSave.push({ ...entry.userMessage, conversationId })
    toSave.push(turn.message)
    // Replace any copy fetched mid-answer now, so the next send or a slow refetch can't bring the blank one back.
    queryClient.setQueryData<ConversationData>(queryKeys.conversation(conversationId), (d) => {
      if (!d) return d
      const messages = [...d.messages]
      for (const m of toSave) {
        const i = messages.findIndex((x) => x.id === m.id)
        if (i === -1) messages.push(m)
        else messages[i] = { ...messages[i]!, ...m }
      }
      return { ...d, messages }
    })
    saveExtras(turn.message.id, { approvals: turn.approvals, deviceActions: turn.deviceActions })
    await cache.saveMessages(conversationId, toSave).catch(() => {})
    if (turn.title) {
      queryClient.setQueryData<Conversation[]>(queryKeys.conversations, (list) => list?.map((c) => (c.id === conversationId ? { ...c, title: turn.title! } : c)))
    }
    if (!late && turn.message.status === 'error') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversations })
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) })
    void queryClient.invalidateQueries({ queryKey: ['usage'] })
    if (turn.memory) void queryClient.invalidateQueries({ queryKey: queryKeys.memories() })
    if (turn.approvals.length) void queryClient.invalidateQueries({ queryKey: queryKeys.approvals })
  }

  const scheduleResume = (key: string, attempt: number) => {
    clearTimeout(retryTimers.get(key))
    const delay = [1000, 2000, 5000, 10_000, 20_000][Math.min(attempt, 4)]!
    retryTimers.set(
      key,
      setTimeout(() => {
        retryTimers.delete(key)
        const entry = get().live[key]
        if (!entry || entry.phase !== 'reconnecting') return
        if (!useNetwork.getState().online || AppState.currentState !== 'active') return // resumed on reconnect/foreground
        void consume(key, 'resume', attempt + 1)
      }, delay),
    )
  }

  /** Runs (or resumes) the stream for an entry until it finishes, breaks, or is stopped. */
  const consume = async (startKey: string, mode: 'start' | 'resume', attempt = 0) => {
    let key = startKey
    const entry0 = get().live[key]
    if (!entry0) return
    controllers.get(key)?.abort()
    const controller = new AbortController()
    controllers.set(key, controller)
    const keyRef = () => key
    let settled = false

    try {
      let stream: AsyncIterable<StreamEvent>
      if (mode === 'resume' && entry0.turn.runId) {
        patch(key, { phase: 'reconnecting', error: undefined })
        if (attempt <= 1) logDiagnostic('chat_resume')
        stream = client().runEvents(entry0.turn.runId, entry0.turn.seq, controller.signal)
      } else {
        let attachmentIds = entry0.uploadedIds ?? entry0.request.attachmentIds ?? []
        if (entry0.files.length && !entry0.uploadedIds) {
          patch(key, { phase: 'uploading', error: undefined })
          const uploaded: Attachment[] = []
          for (const f of entry0.files) uploaded.push(await client().upload(f))
          attachmentIds = uploaded.map((a) => a.id)
          patch(key, (e) => ({
            uploadedIds: attachmentIds,
            userMessage: e.userMessage ? { ...e.userMessage, attachments: uploaded } : e.userMessage,
          }))
        }
        patch(key, { phase: 'sending', error: undefined })
        // A queued request can predate the single-model release. Keep its original privacy choices.
        const options = { ...entry0.request.options, model: FLASH_MODEL }
        delete options.council
        const req: ChatRequest = { ...entry0.request, options, attachmentIds: attachmentIds.length ? attachmentIds : undefined }
        stream = client().chat(req, controller.signal)
      }

      for await (const e of stream) {
        if (controller.signal.aborted) return
        if (e.event.type === 'run') {
          const ev = e.event
          // the Brain accepted the send: it's no longer an outbox item
          void getCache().dequeue(entry0.request.clientRequestId ?? '').catch(() => {})
          patch(key, (en) => ({ userMessage: en.userMessage ? { ...en.userMessage, id: ev.userMessageId, conversationId: ev.conversationId } : undefined }))
          if (key !== ev.conversationId) {
            adopt(key, ev.conversationId)
            key = ev.conversationId
          }
        }
        if (e.event.type === 'device_action') useDeviceActions.getState().receive([e.event.action])
        enqueueEvent(keyRef, e)
        if (e.event.type === 'done') {
          // The Brain keeps the stream open for memory work; the answer itself is ready now.
          await nextFrame()
          if (controller.signal.aborted) return
          settled = true
          await onFinished(key)
        }
      }
      // let the last frame of events land, then persist
      await nextFrame()
      if (controller.signal.aborted) return
      const entry = get().live[key]
      if (entry && !entry.turn.finished) {
        if (!attempt) logDiagnostic('chat_disconnect')
        // stream closed without done/error: treat as a break and resume
        if (entry.turn.runId) {
          patch(key, { phase: 'reconnecting' })
          scheduleResume(key, attempt)
        } else patch(key, { phase: 'failed', error: 'The Brain closed the connection. Try again.' })
        return
      }
      await onFinished(key, settled)
    } catch (err) {
      if (controller.signal.aborted) return
      const e = toBrainError(err)
      if (e.code === 'aborted') return
      if (!attempt) logDiagnostic(e.code === 'offline' || e.code === 'network' ? 'chat_disconnect' : 'chat_rejected')
      const entry = get().live[key]
      if (!entry) return
      // Losing the connection after the answer arrived doesn't undo the answer.
      if (settled) return void onFinished(key, true)
      if (entry.turn.runId && !entry.turn.finished && (e.code === 'network' || e.code === 'offline')) {
        patch(key, { phase: 'reconnecting' })
        scheduleResume(key, attempt)
        return
      }
      if (!entry.turn.runId && (e.code === 'network' || e.code === 'offline')) {
        await queue(key)
        return
      }
      patch(key, (en) => ({
        phase: 'failed',
        error: errorCopy(e),
        turn: { ...en.turn, finished: true, message: { ...en.turn.message, status: 'error', error: { code: e.code === 'network' || e.code === 'offline' || e.code === 'aborted' ? 'internal' : e.code, message: errorCopy(e) } } },
      }))
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    } finally {
      if (controllers.get(key) === controller) controllers.delete(key)
    }
  }

  /** Persist an entry to the outbox; it is sent when the connection returns. */
  const queue = async (key: string) => {
    const entry = get().live[key]
    if (!entry) return
    const item: QueuedSend = {
      id: entry.request.clientRequestId ?? newId('req-'),
      conversationId: key,
      request: entry.request,
      files: entry.files,
      createdAt: entry.userMessage?.createdAt ?? Date.now(),
      attempts: 0,
    }
    const cache = getCache()
    await cache.enqueue(item).catch(() => {})
    if (isLocalKey(key)) {
      const now = Date.now()
      await cache
        .saveConversation({
          id: key, createdAt: now, updatedAt: now, incognito: entry.request.options?.incognito,
          title: entry.request.options?.incognito ? 'Memory off' : entry.request.text.slice(0, 40) || 'New chat',
          preview: entry.request.options?.incognito ? undefined : entry.request.text.slice(0, 120),
        })
        .catch(() => {})
    }
    logDiagnostic('chat_queued')
    patch(key, { phase: 'queued', error: undefined })
  }

  return {
    live: {},
    aliases: {},

    async send(input) {
      logDiagnostic(input.regenerateMessageId ? 'chat_retry' : 'chat_send')
      const key = input.key && input.key !== 'new' ? input.key : newId('local-')
      const clientRequestId = newId('req-')
      const now = Date.now()
      const conversationId = isLocalKey(key) ? undefined : key
      const request: ChatRequest = {
        conversationId,
        text: input.text,
        clientRequestId,
        options: input.options,
        editMessageId: input.editMessageId,
        regenerateMessageId: input.regenerateMessageId,
      }
      const files = input.files ?? []
      const userMessage: Message | undefined = input.regenerateMessageId
        ? undefined
        : {
            id: clientRequestId,
            conversationId: key,
            role: 'user',
            text: input.text,
            status: 'complete',
            createdAt: now,
            attachments: files.length
              ? files.map((f, i) => ({ id: `${clientRequestId}-f${i}`, kind: f.mime.startsWith('image/') ? 'image' : f.mime === 'application/pdf' ? 'pdf' : 'file', name: f.name, mime: f.mime, size: f.size, url: f.uri, width: f.width, height: f.height }))
              : undefined,
          }
      controllers.get(key)?.abort()
      const entry: LiveEntry = { key, turn: newTurn(key, `pending-${clientRequestId}`, now + 1), userMessage, request, files, phase: 'sending' }
      set((s) => ({ live: { ...s.live, [key]: entry } }))
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      if (!useNetwork.getState().online) await queue(key)
      else void consume(key, 'start')
      return key
    },

    async stop(key) {
      const entry = get().live[key]
      if (!entry) return
      clearTimeout(retryTimers.get(key))
      const runId = entry.turn.runId
      patch(key, (e) => ({ phase: 'done', turn: { ...e.turn, finished: true, message: { ...e.turn.message, status: 'stopped' } } }))
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      controllers.get(key)?.abort()
      controllers.delete(key)
      if (runId) await client().stopRun(runId).catch(() => {})
      if (entry.phase === 'queued') await getCache().dequeue(entry.request.clientRequestId ?? '').catch(() => {})
      await onFinished(key)
    },

    async retry(key) {
      logDiagnostic('chat_retry')
      const entry = get().live[key]
      if (!entry) return
      if (entry.turn.runId && !entry.turn.finished) return void consume(key, 'resume')
      // fresh attempt with the same clientRequestId, so the Brain can drop a duplicate
      set((s) => ({ live: { ...s.live, [key]: { ...entry, phase: 'sending', error: undefined, turn: newTurn(entry.turn.conversationId, entry.turn.message.id, Date.now()) } } }))
      if (!useNetwork.getState().online) await queue(key)
      else void consume(key, 'start')
    },

    async discard(key) {
      const entry = get().live[key]
      if (!entry) return
      controllers.get(key)?.abort()
      await getCache().dequeue(entry.request.clientRequestId ?? '').catch(() => {})
      if (isLocalKey(key)) await getCache().deleteConversation(key).catch(() => {})
      set((s) => {
        const live = { ...s.live }
        delete live[key]
        return { live }
      })
    },

    resumeAll() {
      for (const entry of Object.values(get().live)) {
        if (entry.turn.runId && !entry.turn.finished && (entry.phase === 'streaming' || entry.phase === 'reconnecting' || entry.phase === 'sending')) {
          void consume(entry.key, 'resume')
        }
      }
    },

    async flushOutbox() {
      if (!useNetwork.getState().online) return
      for (const entry of Object.values(get().live)) {
        if (entry.phase === 'queued') void consume(entry.key, 'start')
      }
    },

    async loadOutbox() {
      const items = await getCache().outbox().catch(() => [] as QueuedSend[])
      if (!items.length) return
      set((s) => {
        const live = { ...s.live }
        for (const item of items) {
          if (live[item.conversationId]) continue
          live[item.conversationId] = {
            key: item.conversationId,
            turn: newTurn(item.conversationId, `pending-${item.id}`, item.createdAt + 1),
            userMessage: item.request.regenerateMessageId
              ? undefined
              : { id: item.id, conversationId: item.conversationId, role: 'user', text: item.request.text, status: 'complete', createdAt: item.createdAt },
            request: item.request,
            files: item.files,
            phase: 'queued',
          }
        }
        return { live }
      })
      void get().flushOutbox()
    },

    reset() {
      controllers.forEach((c) => c.abort())
      controllers.clear()
      retryTimers.forEach((t) => clearTimeout(t))
      retryTimers.clear()
      set({ live: {}, aliases: {} })
    },
  }
})

/** Follow a local key to the conversation id the Brain gave it. */
export function resolveKey(key: string): string {
  const aliases = useChatRuntime.getState().aliases
  let k = key
  for (let i = 0; i < 5 && aliases[k]; i++) k = aliases[k]!
  return k
}

/** True while this conversation has a reply in progress. */
export function isBusy(entry: LiveEntry | undefined): boolean {
  return !!entry && (entry.phase === 'uploading' || entry.phase === 'sending' || entry.phase === 'streaming' || entry.phase === 'reconnecting')
}

/**
 * The messages to show: what the Brain/cache has, with the live turn merged in. An edit or regenerate
 * hides the replaced part of the branch straight away instead of waiting for the refetch.
 */
export function mergeMessages(persisted: readonly Message[], entry: LiveEntry | undefined): Message[] {
  if (!entry) return [...persisted]
  let list = [...persisted]
  const cutId = entry.request.editMessageId ?? entry.request.regenerateMessageId
  if (cutId) {
    const i = list.findIndex((m) => m.id === cutId)
    const liveIds = new Set([entry.userMessage?.id, entry.turn.message.id])
    // only cut while the replacement isn't in the persisted list yet
    if (i !== -1 && !list.some((m) => liveIds.has(m.id))) list = list.slice(0, i)
  }
  const user = entry.userMessage
  if (user && !list.some((m) => m.id === user.id)) list.push(user)
  const live = entry.turn.message
  const idx = list.findIndex((m) => m.id === live.id)
  const showLive = entry.phase !== 'queued' || !!live.text
  if (idx === -1) {
    if (showLive && entry.phase !== 'queued') list.push(live)
  } else if (!entry.turn.finished || list[idx]!.status === 'streaming') {
    // a copy saved mid-answer is blank or partial, so the live one wins until the finished copy arrives
    list[idx] = live
  }
  return list
}
