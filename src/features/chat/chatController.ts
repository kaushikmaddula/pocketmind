import { onTurnComplete } from '@/lib/afterTurn'
import { db, messagesFor } from '@/lib/db'
import {
  buildContext,
  cachedMemoryPrompt,
  compactionInFlight,
  holdWakeLock,
  idleTimeoutFor,
  lastUserMessage,
  outputCapFor,
  planCompaction,
  resolveEffort,
  shouldPrecompact,
  startCompaction,
  timing,
  waitForCompaction,
  withRetry,
  type BuiltContext,
  type ContextInput,
} from '@/lib/engine'
import { newId } from '@/lib/id'
import { isRetryableError, ProviderError, streamChat, type ChatRequest, type StreamCallbacks } from '@/lib/providers'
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
  type Settings,
} from '@/lib/types'
import { clearLive, setLive, setThoughtDuration, type LiveReply } from './chatStore'
import { MISSING_KEY_CODE } from './errorCopy'
import { mergeCitations, mergeUsage } from './messageUtils'
import { withCost } from './modelSelection'

/** The streaming reply lives in memory (chatStore); Dexie gets a copy this often, when the app hides, and at the end. */
const DB_FLUSH_MS = 1000
const LIVE_LINGER_MS = 1500
/** A send that needs a fresh summary waits at most this long for it, then drops the oldest turns instead. */
const COMPACTION_WAIT_MS = 6000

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
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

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

interface Loaded {
  settings: Settings
  conversation: Conversation
  messages: Message[]
}

/** Everything a reply needs, read in parallel. */
async function load(conversationId: string): Promise<Loaded> {
  const [settings, [conversation, messages]] = await Promise.all([
    getSettings(),
    db.transaction('r', db.conversations, db.messages, () =>
      Promise.all([db.conversations.get(conversationId), messagesFor(conversationId)]),
    ),
  ])
  if (!conversation) throw new Error('This chat no longer exists.')
  return { settings, conversation, messages }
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
  /** called right after a new conversation + messages are saved (the request is already on its way) */
  onCreated?(conversationId: string): void
}

export interface StartedTurn {
  conversationId: string
  /** resolves when the reply is done / stopped / errored; never rejects */
  done: Promise<void>
}

function newConversation(id: string, model: ModelInfo, options: NewChatOptions | undefined, now: number): Conversation {
  return {
    id,
    title: NEW_CHAT_TITLE,
    modelKey: model.key,
    memoryEnabled: options?.memoryEnabled ?? true,
    createdAt: now,
    updatedAt: now,
    ...(options?.systemPrompt?.trim() ? { systemPrompt: options.systemPrompt.trim() } : {}),
    ...(options?.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(options?.webSearch ? { webSearch: true } : {}),
    ...(options?.assistantId ? { assistantId: options.assistantId } : {}),
  }
}

/** The request is already in flight while its rows save; if saving fails, stop the reply and surface the error. */
async function persistedOrStop(run: Run, persisted: Promise<unknown>, done: Promise<void>): Promise<void> {
  try {
    await persisted
  } catch (err) {
    run.stop()
    await done
    throw err
  }
}

/**
 * Saves the user message + an assistant placeholder and streams the reply. The provider request starts before the
 * rows are written. Null if a reply is already running.
 */
export async function sendMessage(opts: SendOptions): Promise<StartedTurn | null> {
  const sentAt = clock()
  const isNew = !opts.conversationId
  const conversationId = opts.conversationId ?? newId()
  const run = reserve(conversationId)
  if (!run) return null
  try {
    const now = Date.now()
    const { settings, conversation: existing, messages: prior } = isNew
      ? { settings: await getSettings(), conversation: undefined, messages: [] as Message[] }
      : await load(conversationId)
    const userAt = Math.max(now, (prior.at(-1)?.createdAt ?? 0) + 1)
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
    const conversation = existing
      ? { ...existing, updatedAt: now, modelKey: opts.model.key }
      : newConversation(conversationId, opts.model, opts.newChat, now)
    const persisted = db.transaction('rw', db.conversations, db.messages, async () => {
      if (existing) await db.conversations.update(conversationId, { updatedAt: now, modelKey: opts.model.key })
      else await db.conversations.add(conversation)
      await db.messages.bulkAdd([user, assistant])
    })
    timing.send(assistant.id, opts.model.key, sentAt)
    const done = startReply({ run, conversationId, assistant, model: opts.model, conversation, settings, history: [...prior, user], persisted })
    await persistedOrStop(run, persisted, done)
    if (isNew) opts.onCreated?.(conversationId)
    return { conversationId, done }
  } catch (err) {
    release(conversationId, run)
    throw err
  }
}

/** Replaces the last assistant reply (or answers a dangling user message) using `model`. */
export async function regenerate(conversationId: string, model: ModelInfo): Promise<void> {
  const sentAt = clock()
  const run = reserve(conversationId)
  if (!run) return
  let done: Promise<void>
  try {
    const { settings, conversation, messages: all } = await load(conversationId)
    const last = all.at(-1)
    const anchor = last?.role === 'assistant' ? all.at(-2) : last
    if (!last || anchor?.role !== 'user') {
      release(conversationId, run)
      return
    }
    const assistant = assistantPlaceholder(conversationId, model.key, Math.max(Date.now(), last.createdAt + 1))
    const persisted = db.transaction('rw', db.conversations, db.messages, async () => {
      if (last.role === 'assistant') await db.messages.delete(last.id)
      await db.messages.add(assistant)
      await db.conversations.update(conversationId, { updatedAt: Date.now(), modelKey: model.key })
    })
    timing.send(assistant.id, model.key, sentAt)
    done = startReply({
      run,
      conversationId,
      assistant,
      model,
      conversation,
      settings,
      history: last.role === 'assistant' ? all.slice(0, -1) : all,
      persisted,
    })
    await persistedOrStop(run, persisted, done)
  } catch (err) {
    release(conversationId, run)
    throw err
  }
  await done
}

/** Saves the edited user message, deletes everything after it, and streams a fresh reply. */
export async function editAndResend(conversationId: string, messageId: string, text: string, model: ModelInfo): Promise<void> {
  const sentAt = clock()
  const run = reserve(conversationId)
  if (!run) return
  let done: Promise<void>
  try {
    const { settings, conversation, messages: all } = await load(conversationId)
    const index = all.findIndex((m) => m.id === messageId)
    const edited = all[index]
    if (!edited || edited.role !== 'user') {
      release(conversationId, run)
      return
    }
    const before = all.slice(0, index)
    const later = all.slice(index + 1).map((m) => m.id)
    // a summary that covers the edited message (or anything after it) no longer matches the chat
    const staleSummary = !!conversation.summary && !before.some((m) => m.id === conversation.summary?.upToMessageId)
    const assistant = assistantPlaceholder(conversationId, model.key, Math.max(Date.now(), (all.at(-1)?.createdAt ?? 0) + 1))
    const persisted = db.transaction('rw', db.conversations, db.messages, async () => {
      await db.messages.update(messageId, { content: text })
      if (later.length) await db.messages.bulkDelete(later)
      await db.messages.add(assistant)
      await db.conversations.update(conversationId, { updatedAt: Date.now(), modelKey: model.key, ...(staleSummary ? { summary: undefined } : {}) })
    })
    timing.send(assistant.id, model.key, sentAt)
    done = startReply({
      run,
      conversationId,
      assistant,
      model,
      conversation: staleSummary ? { ...conversation, summary: undefined } : conversation,
      settings,
      history: [...before, { ...edited, content: text }],
      persisted,
    })
    await persistedOrStop(run, persisted, done)
  } catch (err) {
    release(conversationId, run)
    throw err
  }
  await done
}

/** Streams the rest of an interrupted reply into the same message. An empty one is regenerated instead. */
export async function continueReply(conversationId: string, messageId: string, model: ModelInfo): Promise<void> {
  const sentAt = clock()
  const run = reserve(conversationId)
  if (!run) return
  let done: Promise<void>
  try {
    const { settings, conversation, messages: all } = await load(conversationId)
    const partial = all.at(-1)
    if (!partial || partial.id !== messageId || partial.role !== 'assistant') {
      release(conversationId, run)
      return
    }
    if (!partial.content.trim()) {
      release(conversationId, run)
      await regenerate(conversationId, model)
      return
    }
    const persisted = db.transaction('rw', db.conversations, db.messages, async () => {
      await db.messages.update(messageId, { status: 'streaming', modelKey: model.key, error: undefined, errorCode: undefined })
      await db.conversations.update(conversationId, { updatedAt: Date.now(), modelKey: model.key })
    })
    timing.send(partial.id, model.key, sentAt)
    done = startReply({ run, conversationId, assistant: partial, model, base: partial, conversation, settings, history: all.slice(0, -1), persisted })
    await persistedOrStop(run, persisted, done)
  } catch (err) {
    release(conversationId, run)
    throw err
  }
  await done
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

interface Turn {
  run: Run
  conversationId: string
  /** the reply row: a new placeholder, or the interrupted reply being continued */
  assistant: Message
  model: ModelInfo
  /** the interrupted reply being continued: its text, images, sources and usage are kept and extended */
  base?: Message
  conversation: Conversation
  settings: Settings
  /** stored messages before the reply, ending with the user message it answers */
  history: Message[]
  /** saving the rows of this turn; every write of the reply waits for it, a failure drops the reply */
  persisted: Promise<unknown>
}

function startReply(turn: Turn): Promise<void> {
  startLive(turn.conversationId, turn.assistant.id, turn.base)
  return streamReply(turn)
}

/** Builds the request context. Over budget: waits briefly for a summary of the oldest turns, else drops them. */
async function fitContext(conversationId: string, input: ContextInput, settings: Settings, signal: AbortSignal): Promise<BuiltContext> {
  const context = buildContext(input)
  if (!context.overBudget || !input.autoCompact) return context
  let pending = compactionInFlight(conversationId)
  if (!pending) {
    const plan = planCompaction(input)
    if (plan) pending = startCompaction(conversationId, plan, settings)
  }
  if (!pending) return context
  const summary = await waitForCompaction(pending, COMPACTION_WAIT_MS, signal)
  return summary && summary !== 'timeout' ? buildContext({ ...input, summary }) : context
}

/** After a turn: once a chat nears its budget, summarize the oldest turns in the background so the next send needn't wait. */
async function precompact(conversationId: string, model: ModelInfo, settings: Settings, memoryPrompt: string | null): Promise<void> {
  try {
    if (model.kind !== 'chat' || compactionInFlight(conversationId)) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const [conversation, history] = await db.transaction('r', db.conversations, db.messages, () =>
      Promise.all([db.conversations.get(conversationId), messagesFor(conversationId)]),
    )
    if (!conversation) return
    const input: ContextInput = {
      model,
      history,
      systemPrompt: conversation.systemPrompt,
      memoryPrompt,
      webSearch: !!(conversation.webSearch && model.supportsWebSearch),
      summary: conversation.summary,
      maxOutputTokens: outputCapFor(model),
      autoCompact: true,
    }
    if (!shouldPrecompact(input)) return
    const plan = planCompaction(input)
    if (plan) await startCompaction(conversationId, plan, settings)
  } catch {
    // background; the next send compacts (or trims) on its own
  }
}

async function streamReply(turn: Turn): Promise<void> {
  const { run, conversationId, assistant, model, base, conversation, settings, history } = turn
  const id = assistant.id
  const signal = run.controller.signal
  const saved = turn.persisted.then(
    () => true,
    () => false,
  )
  const baseCitations = base?.citations ?? []
  const baseImageCount = base?.images?.length ?? 0
  let content = base?.content ?? ''
  let reasoning = base?.reasoning ?? ''
  let images: GeneratedImage[] = base?.images ?? []
  let citations: Citation[] = baseCitations
  let imagesDirty = false
  let citationsDirty = false
  /** text, reasoning or an image arrived: failures are no longer retried */
  let received = false
  let retrying = false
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
  const releaseWakeLock = holdWakeLock()

  const snapshot = (finished: boolean): LiveReply => ({
    messageId: id,
    content,
    reasoning,
    images,
    citations,
    finished,
    ...(retrying && !finished ? { retrying: true } : {}),
  })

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
    void saved.then((ok) => {
      if (ok && !settled) void db.messages.update(id, changes)
    })
  }
  const onDelta = () => {
    frame ??= nextFrame(pushUi)
    timer ??= setTimeout(flush, DB_FLUSH_MS)
  }
  const onOutput = () => {
    if (!received) {
      received = true
      retrying = false
      timing.firstByte(id)
    }
    onDelta()
  }

  // iOS suspends a backgrounded PWA and kills its fetches; a failure after that is an interruption, not an error.
  const hasDocument = typeof document !== 'undefined'
  let wentHidden = hasDocument && document.visibilityState === 'hidden'
  const onVisibility = () => {
    if (document.visibilityState !== 'hidden') return
    wentHidden = true
    // the page may be frozen any moment now: save what has arrived
    if (timer !== undefined) {
      clearTimeout(timer)
      flush()
    }
  }
  if (hasDocument) document.addEventListener('visibilitychange', onVisibility)

  let settling: Promise<boolean> | undefined
  /** Writes the final state exactly once. Resolves true if the message still exists (false for later calls). */
  const settle = (changes: Partial<Message>): Promise<boolean> => {
    if (settling) return settling.then(() => false)
    timeThought()
    settled = true
    retrying = false
    releaseWakeLock()
    if (hasDocument) document.removeEventListener('visibilitychange', onVisibility)
    if (frame !== undefined) cancelFrame(frame)
    if (timer !== undefined) clearTimeout(timer)
    setLive(conversationId, snapshot(true))
    setTimeout(() => timing.end(id), 5000)
    settling = (async () => {
      try {
        if (!(await saved)) return false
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
    })()
    return settling
  }
  /** Keeps the partial reply without an error banner and offers "Continue". */
  const interrupt = () => settle({ status: 'stopped', interrupted: true })

  run.stop = () => {
    run.controller.abort()
    void settle({ status: 'stopped' }).catch(() => undefined)
  }

  const callbacks: StreamCallbacks = {
    onText(delta) {
      if (settled || !delta) return
      timeThought()
      content += delta
      onOutput()
    },
    onReasoning(delta) {
      if (settled || !delta) return
      reasoning += delta
      onOutput()
    },
    onImage(image) {
      if (settled) return
      timeThought()
      images = [...images, { id: newId(), mimeType: image.mimeType, blob: image.blob }]
      imagesDirty = true
      onOutput()
    },
    onCitations(list) {
      if (settled) return
      citations = mergeCitations(baseCitations, list)
      citationsDirty = true
      onDelta()
    },
  }

  try {
    if (signal.aborted) {
      await settle({ status: 'stopped' })
      return
    }
    const apiKey = settings.keys[model.provider]
    if (!apiKey) {
      await settle({ status: 'error', errorCode: MISSING_KEY_CODE, error: 'No API key for this provider.' })
      return
    }
    const memoryPrompt = settings.memoryEnabled && conversation.memoryEnabled ? await cachedMemoryPrompt() : null
    if (settled) return

    const prompt = lastUserMessage(history)
    const reasoningEffort = resolveEffort(model, conversation.reasoningEffort, { text: prompt?.content ?? '', attachments: prompt?.attachments })
    const maxOutputTokens = outputCapFor(model)
    // same condition that enables the provider's web-search tool: when search is on, the model also gets the search policy
    const webSearch = !!(conversation.webSearch && model.supportsWebSearch)
    const input: ContextInput = {
      model,
      history,
      systemPrompt: conversation.systemPrompt,
      memoryPrompt,
      webSearch,
      summary: conversation.summary,
      ...(base ? { partial: base.content } : {}),
      maxOutputTokens,
      autoCompact: settings.autoCompact !== false,
    }
    const context = await fitContext(conversationId, input, settings, signal)
    if (settled) return

    const request: ChatRequest = {
      model,
      apiKey,
      messages: context.messages,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      ...(webSearch ? { webSearch: true } : {}),
      routing: settings.routing ?? 'fastest',
      promptCache: true,
      cacheKey: conversationId,
      idleTimeoutMs: idleTimeoutFor(model, reasoningEffort),
      signal,
    }
    const result = await withRetry(
      () => {
        timing.request(id)
        return streamChat(request, callbacks)
      },
      {
        signal,
        received: () => received,
        isRetryable: isRetryableError,
        // a backgrounded iOS PWA can't keep a connection; that case is handled as an interruption below
        canRetry: () => !hasDocument || document.visibilityState !== 'hidden',
        onRetry: () => {
          retrying = true
          citations = baseCitations
          if (!settled) setLive(conversationId, snapshot(false))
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
      if (input.autoCompact) void precompact(conversationId, model, settings, memoryPrompt)
    }
  } catch (err) {
    if (settled) return
    if (signal.aborted || (err instanceof ProviderError && err.code === 'aborted')) {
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
  } finally {
    // a Stop settles from outside this flow; `done` resolves only once its final write landed
    await settling?.catch(() => false)
  }
}
