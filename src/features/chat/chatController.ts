import Dexie from 'dexie'
import { onTurnComplete } from '@/lib/afterTurn'
import { db, messagesFor } from '@/lib/db'
import { newId } from '@/lib/id'
import { buildMemoryPrompt } from '@/lib/memory'
import { ProviderError, streamChat } from '@/lib/providers'
import { getSettings, touchRecentModel } from '@/lib/settings'
import {
  NEW_CHAT_TITLE,
  type Attachment,
  type Citation,
  type Conversation,
  type GeneratedImage,
  type Message,
  type ModelInfo,
  type ReasoningEffort,
} from '@/lib/types'
import { clearLive, setLive, setThoughtDuration, type LiveReply } from './chatStore'
import { MISSING_KEY_CODE } from './errorCopy'
import { mergeCitations, mergeUsage } from './messageUtils'
import { effectiveEffort, withCost } from './modelSelection'
import { buildContinuationMessages, buildRequestMessages } from './requestBuilder'

const DB_FLUSH_MS = 250
const LIVE_LINGER_MS = 1500

interface Run {
  controller: AbortController
  stop(): void
}

/** Module-level so a reply keeps streaming across ChatScreen remounts. Keyed by conversation id. */
const runs = new Map<string, Run>()

export function hasActiveRun(conversationId: string): boolean {
  return runs.has(conversationId)
}

export function stopReply(conversationId: string): void {
  runs.get(conversationId)?.stop()
}

/** Aborts every in-flight reply. Call before wiping conversations so deleted chats don't keep burning API quota. */
export function stopAllRuns(): void {
  for (const run of runs.values()) run.stop()
}

const nextFrame: (cb: () => void) => number =
  typeof requestAnimationFrame === 'function' ? (cb) => requestAnimationFrame(cb) : (cb) => window.setTimeout(cb, 16)
const cancelFrame: (id: number) => void =
  typeof cancelAnimationFrame === 'function' ? (id) => cancelAnimationFrame(id) : (id) => window.clearTimeout(id)

function reserve(conversationId: string): Run | null {
  if (runs.has(conversationId)) return null
  const controller = new AbortController()
  const run: Run = { controller, stop: () => controller.abort() }
  runs.set(conversationId, run)
  return run
}

function release(conversationId: string, run: Run): void {
  if (runs.get(conversationId) === run) runs.delete(conversationId)
}

function assistantPlaceholder(conversationId: string, modelKey: string, createdAt: number): Message {
  return { id: newId(), conversationId, role: 'assistant', content: '', modelKey, status: 'streaming', createdAt }
}

async function lastCreatedAt(conversationId: string): Promise<number> {
  const last = await db.messages
    .where('[conversationId+createdAt]')
    .between([conversationId, Dexie.minKey], [conversationId, Dexie.maxKey])
    .last()
  return last?.createdAt ?? 0
}

export interface NewChatOptions {
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  memoryEnabled: boolean
  webSearch?: boolean
  /** Assistant the chat was started with */
  assistantId?: string
}

export interface SendOptions {
  /** undefined = create a new conversation */
  conversationId?: string
  model: ModelInfo
  text: string
  attachments?: Attachment[]
  /** settings for the conversation created on first send */
  newChat?: NewChatOptions
  /** called right after a new conversation + messages are saved, before streaming starts */
  onCreated?(conversationId: string): void
}

export interface StartedTurn {
  conversationId: string
  /** resolves when the reply is done / stopped / errored; never rejects */
  done: Promise<void>
}

/** Saves the user message + an assistant placeholder, then streams the reply. Null if a reply is already running. */
export async function sendMessage(opts: SendOptions): Promise<StartedTurn | null> {
  const isNew = !opts.conversationId
  const conversationId = opts.conversationId ?? newId()
  const run = reserve(conversationId)
  if (!run) return null
  try {
    const now = Date.now()
    const userAt = Math.max(now, (isNew ? 0 : await lastCreatedAt(conversationId)) + 1)
    const user: Message = {
      id: newId(),
      conversationId,
      role: 'user',
      content: opts.text,
      status: 'done',
      createdAt: userAt,
      ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
    }
    const assistant = assistantPlaceholder(conversationId, opts.model.key, userAt + 1)
    await db.transaction('rw', db.conversations, db.messages, async () => {
      if (isNew) {
        const conversation: Conversation = {
          id: conversationId,
          title: NEW_CHAT_TITLE,
          modelKey: opts.model.key,
          memoryEnabled: opts.newChat?.memoryEnabled ?? true,
          createdAt: now,
          updatedAt: now,
          ...(opts.newChat?.systemPrompt?.trim() ? { systemPrompt: opts.newChat.systemPrompt.trim() } : {}),
          ...(opts.newChat?.reasoningEffort ? { reasoningEffort: opts.newChat.reasoningEffort } : {}),
          ...(opts.newChat?.webSearch ? { webSearch: true } : {}),
          ...(opts.newChat?.assistantId ? { assistantId: opts.newChat.assistantId } : {}),
        }
        await db.conversations.add(conversation)
      } else {
        await db.conversations.update(conversationId, { updatedAt: now, modelKey: opts.model.key })
      }
      await db.messages.bulkAdd([user, assistant])
    })
    startLive(conversationId, assistant.id)
    if (isNew) opts.onCreated?.(conversationId)
    return { conversationId, done: streamReply(run, conversationId, assistant, opts.model) }
  } catch (err) {
    release(conversationId, run)
    throw err
  }
}

/** Replaces the last assistant reply (or answers a dangling user message) using `model`. */
export async function regenerate(conversationId: string, model: ModelInfo): Promise<void> {
  const run = reserve(conversationId)
  if (!run) return
  let assistant: Message
  try {
    const all = await messagesFor(conversationId)
    const last = all.at(-1)
    const anchor = last?.role === 'assistant' ? all.at(-2) : last
    if (!last || anchor?.role !== 'user') {
      release(conversationId, run)
      return
    }
    assistant = assistantPlaceholder(conversationId, model.key, Math.max(Date.now(), last.createdAt + 1))
    await db.transaction('rw', db.conversations, db.messages, async () => {
      if (last.role === 'assistant') await db.messages.delete(last.id)
      await db.messages.add(assistant)
      await db.conversations.update(conversationId, { updatedAt: Date.now(), modelKey: model.key })
    })
  } catch (err) {
    release(conversationId, run)
    throw err
  }
  startLive(conversationId, assistant.id)
  await streamReply(run, conversationId, assistant, model)
}

/** Saves the edited user message, deletes everything after it, and streams a fresh reply. */
export async function editAndResend(conversationId: string, messageId: string, text: string, model: ModelInfo): Promise<void> {
  const run = reserve(conversationId)
  if (!run) return
  let assistant: Message
  try {
    const all = await messagesFor(conversationId)
    const index = all.findIndex((m) => m.id === messageId)
    const edited = all[index]
    if (!edited || edited.role !== 'user') {
      release(conversationId, run)
      return
    }
    const later = all.slice(index + 1).map((m) => m.id)
    assistant = assistantPlaceholder(conversationId, model.key, Math.max(Date.now(), (all.at(-1)?.createdAt ?? 0) + 1))
    await db.transaction('rw', db.conversations, db.messages, async () => {
      await db.messages.update(messageId, { content: text })
      if (later.length) await db.messages.bulkDelete(later)
      await db.messages.add(assistant)
      await db.conversations.update(conversationId, { updatedAt: Date.now(), modelKey: model.key })
    })
  } catch (err) {
    release(conversationId, run)
    throw err
  }
  startLive(conversationId, assistant.id)
  await streamReply(run, conversationId, assistant, model)
}

/** Streams the rest of an interrupted reply into the same message. An empty one is regenerated instead. */
export async function continueReply(conversationId: string, messageId: string, model: ModelInfo): Promise<void> {
  const run = reserve(conversationId)
  if (!run) return
  let base: Message
  try {
    const partial = (await messagesFor(conversationId)).at(-1)
    if (!partial || partial.id !== messageId || partial.role !== 'assistant') {
      release(conversationId, run)
      return
    }
    if (!partial.content.trim()) {
      release(conversationId, run)
      await regenerate(conversationId, model)
      return
    }
    base = partial
    await db.transaction('rw', db.conversations, db.messages, async () => {
      await db.messages.update(messageId, { status: 'streaming', modelKey: model.key, error: undefined, errorCode: undefined })
      await db.conversations.update(conversationId, { updatedAt: Date.now(), modelKey: model.key })
    })
  } catch (err) {
    release(conversationId, run)
    throw err
  }
  startLive(conversationId, base.id, base)
  await streamReply(run, conversationId, base, model, base)
}

function startLive(conversationId: string, messageId: string, base?: Message): void {
  setLive(conversationId, {
    messageId,
    content: base?.content ?? '',
    reasoning: base?.reasoning ?? '',
    images: base?.images ?? [],
    citations: base?.citations ?? [],
    finished: false,
  })
}

/** `base` = the interrupted reply being continued: its text, images, sources and usage are kept and extended. */
async function streamReply(run: Run, conversationId: string, assistant: Message, model: ModelInfo, base?: Message): Promise<void> {
  const id = assistant.id
  const baseCitations = base?.citations ?? []
  const baseImageCount = base?.images?.length ?? 0
  let content = base?.content ?? ''
  let reasoning = base?.reasoning ?? ''
  let images: GeneratedImage[] = base?.images ?? []
  let citations: Citation[] = baseCitations
  let imagesDirty = false
  let citationsDirty = false
  let settled = false
  let frame: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const startedAt = Date.now()
  // a continued reply keeps the thinking time of its first part
  let thoughtTimed = !!base?.reasoning
  /** "Thought for Ns": time from the request to the first answer output */
  const timeThought = () => {
    if (thoughtTimed || !reasoning) return
    thoughtTimed = true
    setThoughtDuration(id, Date.now() - startedAt)
  }

  // iOS suspends a backgrounded PWA and kills its fetches; a failure after that is an interruption, not an error.
  const hasDocument = typeof document !== 'undefined'
  let wentHidden = hasDocument && document.visibilityState === 'hidden'
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') wentHidden = true
  }
  if (hasDocument) document.addEventListener('visibilitychange', onVisibility)

  const snapshot = (finished: boolean): LiveReply => ({ messageId: id, content, reasoning, images, citations, finished })

  const pushUi = () => {
    frame = undefined
    if (!settled) setLive(conversationId, snapshot(false))
  }
  const flush = () => {
    timer = undefined
    if (settled) return
    const changes: Partial<Message> = { content, reasoning: reasoning || undefined }
    if (imagesDirty) {
      changes.images = images
      imagesDirty = false
    }
    if (citationsDirty) {
      changes.citations = citations
      citationsDirty = false
    }
    void db.messages.update(id, changes)
  }
  const onDelta = () => {
    frame ??= nextFrame(pushUi)
    timer ??= setTimeout(flush, DB_FLUSH_MS)
  }

  /** Writes the final state exactly once. Resolves true if the message still exists. */
  const settle = async (changes: Partial<Message>): Promise<boolean> => {
    if (settled) return false
    timeThought()
    settled = true
    if (hasDocument) document.removeEventListener('visibilitychange', onVisibility)
    if (frame !== undefined) cancelFrame(frame)
    if (timer !== undefined) clearTimeout(timer)
    setLive(conversationId, snapshot(true))
    try {
      const updated = await db.messages.update(id, {
        content,
        reasoning: reasoning || undefined,
        images: images.length ? images : undefined,
        citations: citations.length ? citations : undefined,
        interrupted: undefined,
        ...changes,
      })
      return updated > 0
    } finally {
      release(conversationId, run)
      setTimeout(() => clearLive(conversationId, id), LIVE_LINGER_MS)
    }
  }
  /** Keeps the partial reply without an error banner and offers "Continue". */
  const interrupt = () => settle({ status: 'stopped', interrupted: true })

  run.stop = () => {
    run.controller.abort()
    void settle({ status: 'stopped' }).catch(() => undefined)
  }

  try {
    if (run.controller.signal.aborted) {
      await settle({ status: 'stopped' })
      return
    }
    const [settings, conversation] = await Promise.all([getSettings(), db.conversations.get(conversationId)])
    if (!conversation) throw new Error('This chat no longer exists.')
    const apiKey = settings.keys[model.provider]
    if (!apiKey) {
      await settle({ status: 'error', errorCode: MISSING_KEY_CODE, error: 'No API key for this provider.' })
      return
    }
    const history = (await messagesFor(conversationId)).filter((m) => m.id !== id && m.createdAt < assistant.createdAt)
    const memoryPrompt =
      settings.memoryEnabled && conversation.memoryEnabled ? await buildMemoryPrompt().catch(() => null) : null
    if (settled) return

    const input = {
      systemPrompt: conversation.systemPrompt,
      memoryPrompt,
      history,
      model,
      // same condition that enables the provider's web-search plugin below:
      // when search is on, the model also gets the search-judgment policy
      webSearch: conversation.webSearch && model.supportsWebSearch,
    }
    const result = await streamChat(
      {
        model,
        apiKey,
        messages: base ? buildContinuationMessages({ ...input, partial: base.content }) : buildRequestMessages(input),
        reasoningEffort: effectiveEffort(model, conversation.reasoningEffort),
        ...(conversation.webSearch && model.supportsWebSearch ? { webSearch: true } : {}),
        signal: run.controller.signal,
      },
      {
        onText(delta) {
          if (settled || !delta) return
          timeThought()
          content += delta
          onDelta()
        },
        onReasoning(delta) {
          if (settled || !delta) return
          reasoning += delta
          onDelta()
        },
        onImage(image) {
          if (settled) return
          timeThought()
          images = [...images, { id: newId(), mimeType: image.mimeType, blob: image.blob }]
          imagesDirty = true
          onDelta()
        },
        onCitations(list) {
          if (settled) return
          citations = mergeCitations(baseCitations, list)
          citationsDirty = true
          onDelta()
        },
      },
    )

    // No finish reason and no usage: the connection closed mid-reply.
    if (!result.finishReason && !result.usage && content.trim()) {
      await interrupt()
      return
    }
    const usage = mergeUsage(base?.usage, withCost(result.usage, model, images.length - baseImageCount))
    if (!(await settle({ status: 'done', ...(usage ? { usage } : {}) }))) return
    try {
      // modelKey is written at send/regenerate/edit/continue time; don't clobber a model the user picked mid-stream.
      await db.conversations.update(conversationId, { updatedAt: Date.now() })
      await touchRecentModel(model.key)
    } finally {
      void onTurnComplete(conversationId, id).catch(() => undefined)
    }
  } catch (err) {
    if (settled) return
    if (run.controller.signal.aborted || (err instanceof ProviderError && err.code === 'aborted')) {
      await settle({ status: 'stopped' }).catch(() => undefined)
      return
    }
    const code = err instanceof ProviderError ? err.code : 'unknown'
    if ((code === 'network' && content.trim()) || (wentHidden && (code === 'network' || code === 'unknown'))) {
      await interrupt().catch(() => undefined)
      return
    }
    await settle({
      status: 'error',
      errorCode: code,
      error: err instanceof Error ? err.message : String(err),
    }).catch(() => undefined)
  }
}
