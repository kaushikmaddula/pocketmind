/**
 * POST /v1/chat: one turn = conversation + user message + streaming assistant message + a run whose events are
 * persisted. The turn runs as DO background work, independent of the HTTP connection that started it.
 */
import { COUNCIL_UNAVAILABLE, GENERATION_MODEL } from './generation'
import type { Attachment, ChatRequest, Conversation, Effort, ErrorCode, Id, Message, Usage } from '../../../shared/protocol'
import { BrainError, type ChatMessage, type ContentPart, type LoopResult, type TurnInput, type TurnPlan } from '../contracts'
import { attachmentToContentWith, getAttachment } from './attachments'
import {
  DEFAULT_TITLE,
  appendMessage,
  createConversation,
  getConversation,
  getConversationSummary,
  getMessage,
  listMessages,
  setAutoTitle,
  updateConversation,
  updateMessage,
} from './conversations'
import type { BrainCore, CoreRunContext } from './core'
import { newId } from './ids'
import { runAgentLoopImpl } from './loop'
import { badRequest, estimateTokens, isObj, notFound, toBrainError } from './util'

/** History above this (estimated tokens) gets older turns compacted into a summary. */
export const COMPACT_AT_TOKENS = 48_000
const KEEP_RECENT = 8
/** Attachments are re-sent as content only for the last few user messages. */
const ATTACH_RECENT_USER_MSGS = 3
const AFTER_TURN_TIMEOUT_MS = 30_000

function validate(body: unknown): ChatRequest {
  if (!isObj(body)) throw badRequest('Body must be a JSON object')
  const req = body as unknown as ChatRequest
  if (typeof req.text !== 'string') throw badRequest('text is required')
  if (req.text.length > 200_000) throw badRequest('text is too long')
  if (req.attachmentIds !== undefined && (!Array.isArray(req.attachmentIds) || req.attachmentIds.some((a) => typeof a !== 'string'))) {
    throw badRequest('attachmentIds must be a list of ids')
  }
  if (!req.text.trim() && !req.attachmentIds?.length && !req.regenerateMessageId) throw badRequest('Say something first')
  if (req.options !== undefined && !isObj(req.options)) throw badRequest('options must be an object')
  if (req.options?.council != null && (!Array.isArray(req.options.council) || req.options.council.length)) throw badRequest(COUNCIL_UNAVAILABLE)
  for (const id of [req.options?.assistantId, req.options?.projectId]) {
    if (id !== undefined && (typeof id !== 'string' || !id.trim() || id.length > 200)) throw badRequest('Invalid assistant or project ID')
  }
  if (req.clientRequestId !== undefined && (typeof req.clientRequestId !== 'string' || req.clientRequestId.length > 200)) {
    throw badRequest('clientRequestId must be a short string')
  }
  return req
}

export function startChat(core: BrainCore, body: unknown): Response {
  const req = validate(body)
  const db = core.db
  if (req.clientRequestId) {
    const existing = core.hub.byClientRequest(req.clientRequestId)
    if (existing) return core.hub.sse(existing.id, 0)
  }

  let conv: Conversation
  let isNew = false
  if (req.conversationId) {
    const found = getConversation(db, req.conversationId)
    if (!found) throw notFound('Conversation')
    if (req.options?.incognito === true && !found.incognito) throw badRequest('Start a new chat to turn memory off')
    conv = found
  } else {
    isNew = true
    conv = createConversation(db, {
      assistantId: req.options?.assistantId,
      projectId: req.options?.projectId,
      incognito: req.options?.incognito,
      model: GENERATION_MODEL,
    })
  }

  const attachments: Attachment[] = []
  for (const id of req.attachmentIds ?? []) {
    const att = getAttachment(db, id)
    if (!att) throw badRequest(`Unknown attachment ${id}`)
    attachments.push(att)
  }

  let userMsg: Message
  if (req.regenerateMessageId) {
    const target = getMessage(db, req.regenerateMessageId)
    if (!target || target.conversationId !== conv.id || target.role !== 'assistant') throw badRequest('regenerateMessageId must be an assistant message of this chat')
    const parent = target.parentId ? getMessage(db, target.parentId) : undefined
    if (!parent || parent.role !== 'user') throw badRequest('That answer has no question to regenerate from')
    userMsg = parent
  } else {
    let parentId = conv.headMessageId
    if (req.editMessageId) {
      const edited = getMessage(db, req.editMessageId)
      if (!edited || edited.conversationId !== conv.id || edited.role !== 'user') throw badRequest('editMessageId must be a user message of this chat')
      // The edit becomes a sibling of the original: a new branch from the same point.
      parentId = edited.parentId
    }
    userMsg = appendMessage(db, {
      conversationId: conv.id,
      role: 'user',
      text: req.text,
      attachments: attachments.length ? attachments : undefined,
      status: 'complete',
      parentId,
    })
  }

  const assistantMsg = appendMessage(db, {
    conversationId: conv.id,
    role: 'assistant',
    text: '',
    status: 'streaming',
    parentId: userMsg.id,
  })

  const runId = newId()
  const signal = core.hub.create({
    id: runId,
    kind: 'chat',
    conversationId: conv.id,
    userMessageId: userMsg.id,
    assistantMessageId: assistantMsg.id,
    clientRequestId: req.clientRequestId,
  })
  const ctx = core.runContext({ runId, kind: 'chat', signal, conversationId: conv.id, incognito: conv.incognito })
  ctx.emit({ type: 'run', runId, conversationId: conv.id, userMessageId: userMsg.id, assistantMessageId: assistantMsg.id })

  if (!conv.incognito && (isNew || conv.title === DEFAULT_TITLE) && req.text.trim()) {
    const title = quickTitle(req.text)
    if (setAutoTitle(db, conv.id, title)) ctx.emit({ type: 'title', conversationId: conv.id, title })
  }

  core.track(runTurn(core, ctx, conv.id, userMsg, assistantMsg.id, req))
  return core.hub.sse(runId, 0)
}

/** First line of the question, trimmed to a few words, until the harness writes a better one. */
export function quickTitle(text: string): string {
  const line = text.trim().split('\n')[0]!.replace(/\s+/g, ' ')
  if (line.length <= 60) return line
  const cut = line.slice(0, 60)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40))}…`
}

async function compact(
  core: BrainCore,
  ctx: CoreRunContext,
  conversationId: Id,
  history: Message[],
): Promise<{ history: Message[]; summary?: string }> {
  const saved = getConversationSummary(core.db, conversationId)
  const idx = saved.upto ? history.findIndex((m) => m.id === saved.upto) : -1
  let recent = idx >= 0 ? history.slice(idx + 1) : history
  let summary = idx >= 0 ? saved.summary : undefined
  const size = recent.reduce((n, m) => n + estimateTokens(m.text), 0) + estimateTokens(summary ?? '')
  if (size <= COMPACT_AT_TOKENS || recent.length <= KEEP_RECENT) return { history: recent, summary }
  let cut = recent.length - KEEP_RECENT
  // Keep the window starting on a user turn (some providers reject a leading assistant message).
  while (cut < recent.length - 1 && recent[cut]!.role === 'assistant') cut++
  const older = recent.slice(0, cut)
  const step = ctx.step('think', 'Summarizing earlier messages to keep the chat fast')
  try {
    const input: Message[] = summary
      ? [{ id: 'summary', conversationId, role: 'assistant', text: `Summary of the conversation so far:\n${summary}`, status: 'complete', createdAt: 0 }, ...older]
      : older
    const next = (await core.harness.hooks.summarize(input, ctx)).trim()
    if (next) {
      updateConversation(core.db, conversationId, { summary: next, summaryUpto: older[older.length - 1]!.id })
      recent = recent.slice(older.length)
      summary = next
    }
    step.done(`${older.length} older messages summarized`)
  } catch (err) {
    // Compaction is an optimisation: on failure send the full history and let the model's context decide.
    step.fail(toBrainError(err).message)
  }
  return { history: recent, summary }
}

export async function toChatMessages(ctx: CoreRunContext, history: Message[]): Promise<ChatMessage[]> {
  const out: ChatMessage[] = []
  const userIdx = history.map((m, i) => (m.role === 'user' ? i : -1)).filter((i) => i >= 0)
  const withFiles = new Set(userIdx.slice(-ATTACH_RECENT_USER_MSGS))
  for (let i = 0; i < history.length; i++) {
    const m = history[i]!
    if (m.role === 'assistant') {
      if (m.text.trim()) out.push({ role: 'assistant', content: m.text })
      continue
    }
    if (!m.attachments?.length) {
      out.push({ role: 'user', content: m.text })
      continue
    }
    if (!withFiles.has(i)) {
      const names = m.attachments.map((a) => a.name).join(', ')
      out.push({ role: 'user', content: `${m.text}\n\n[earlier attachments: ${names}]` })
      continue
    }
    const parts: ContentPart[] = []
    if (m.text.trim()) parts.push({ type: 'text', text: m.text })
    for (const a of m.attachments) {
      try {
        parts.push(await attachmentToContentWith(ctx.files, a))
      } catch (err) {
        if (i === userIdx.at(-1)) throw err
        // A failed attachment must not block all subsequent replies in this chat.
        parts.push({ type: 'text', text: '[An earlier attachment could not be read.]' })
      }
    }
    out.push({ role: 'user', content: parts })
  }
  return out
}

function turnInput(core: BrainCore, conv: Conversation, history: Message[], userMsg: Message, req: ChatRequest, summary?: string): TurnInput {
  const s = core.settings()
  const o = req.options ?? {}
  const input: TurnInput = {
    conversationId: conv.id,
    history,
    userText: userMsg.text,
    attachments: userMsg.attachments,
    options: {
      model: GENERATION_MODEL,
      effort: (o.effort ?? conv.effort ?? s.defaultEffort) as Effort,
      webSearch: o.webSearch === 'off' || o.webSearch === 'on' ? o.webSearch : s.webSearchDefault,
      verify: o.verify ?? false,
    },
  }
  if (o.research === true && input.options.webSearch !== 'off') input.options.research = true
  const assistantId = o.assistantId ?? conv.assistantId
  if (assistantId) {
    input.options.assistantId = assistantId
    const assistant = core.agents.hooks.getAssistant?.(core.db, assistantId)
    if (assistant) {
      input.assistant = assistant
      if ((!o.effort || o.effort === 'auto') && !conv.effort && assistant.effort) input.options.effort = assistant.effort
    }
  }
  // A stale client cannot redirect this chat's memory to a different project.
  if (conv.projectId) {
    input.options.projectId = conv.projectId
    input.project = core.agents.hooks.getProject?.(core.db, conv.projectId)
  }
  if (conv.instructions) input.instructions = conv.instructions
  if (summary) input.summary = summary
  return input
}

function resolveTools(ctx: CoreRunContext, names: string[]) {
  const all = ctx.tools()
  if (!names.length) return []
  const want = new Set(names)
  return all.filter((t) => want.has(t.name))
}

async function runTurn(core: BrainCore, ctx: CoreRunContext, conversationId: Id, userMsg: Message, assistantId: Id, req: ChatRequest): Promise<void> {
  const db = core.db
  let plan: TurnPlan | undefined
  let input: TurnInput | undefined
  let result: LoopResult | undefined
  let final: Message | undefined
  try {
    const conv = getConversation(db, conversationId)!
    const branch = listMessages(db, conversationId, { headMessageId: userMsg.id })
    const compacted = await compact(core, ctx, conversationId, branch)
    input = turnInput(core, conv, compacted.history, userMsg, req, compacted.summary)
    ctx.webOff = input.options.webSearch === 'off'
    ctx.hasAttachments = !!input.attachments?.length
    ctx.projectId = input.options.projectId
    ctx.assistantTools = input.assistant?.tools
    ctx.memoryDisabled = !ctx.settings().memoryEnabled || (!!input.options.assistantId && !input.assistant?.memory)
    plan = await core.harness.hooks.planTurn(input, ctx)
    const route = ctx.step('route', 'DeepSeek Flash', { model: plan.model })
    ctx.emit({ type: 'route', model: plan.model, effort: plan.effort, reason: plan.reason })
    route.done(plan.reason)

    const messages: ChatMessage[] = [...plan.system]
    if (compacted.summary) messages.push({ role: 'system', content: `Summary of the earlier part of this conversation:\n${compacted.summary}` })
    messages.push(...(await toChatMessages(ctx, compacted.history)))

    if (plan.delegate) {
      result = await core.agents.hooks.runDelegated(input, plan, ctx)
    } else {
      result = await runAgentLoopImpl(ctx, {
        model: GENERATION_MODEL,
        onlineQuery: ctx.webOff ? undefined : input.userText,
        webOff: ctx.webOff,
        messages,
        tools: resolveTools(ctx, plan.tools),
        reasoning: plan.reasoning,
        maxTokens: plan.maxTokens,
        temperature: plan.temperature,
        plugins: plan.plugins,
        feature: 'chat',
        streamToOwner: true,
      })
    }

    let text = result.text
    // Deep research already verifies against the collected evidence in its own critic step.
    if (plan.delegate !== 'research' && plan.verify && result.finishReason !== 'cancelled' && result.finishReason !== 'budget_exceeded' && text.trim()) {
      const check = ctx.step('check', 'Checking the answer', { model: GENERATION_MODEL })
      try {
        const v = await core.harness.hooks.verify(input, plan, result, ctx)
        if (!v.ok && v.revised?.trim()) {
          text = v.revised
          ctx.emit({ type: 'replace', text })
          check.done(`Revised: ${v.issues.join('; ') || 'improved the answer'}`)
        } else check.done(v.issues.length ? v.issues.join('; ') : 'Looks right')
      } catch (err) {
        check.fail(toBrainError(err).message)
      }
    }

    if (result.finishReason === 'length' && text.trim() && text === result.text) {
      const note = '\n\n*This answer reached its length limit. Say “continue” for the rest.*'
      text += note
      ctx.emit({ type: 'text', delta: note })
    }

    let status: Message['status'] = 'complete'
    let error: Message['error']
    if (result.finishReason === 'cancelled') status = 'stopped'
    else if (result.finishReason === 'budget_exceeded') {
      status = 'error'
      error = { code: 'budget_exceeded', message: budgetMessage(ctx) }
    }
    if (plan.delegate === 'research' && status === 'complete') {
      const writerFailed = [...ctx.state.steps.values()].some(s => s.status === 'error' &&
        (s.name === 'writer' || (s.kind === 'check' && s.detail === 'Could not verify the answer. Showing Exa sources.')))
      if (writerFailed || !result.citations.length) {
        status = 'error'
        error = writerFailed
          ? { code: 'provider_error', message: 'Only source notes are available. Retry to generate a full answer.' }
          : { code: 'tool_error', message: 'No verified sources were available for this report.' }
      }
    }
    if (!text.trim() && status === 'complete' && !result.imageIds.length) {
      text = result.finishReason === 'max_steps' ? 'I ran out of steps before finishing. Ask me to continue.' : ''
      if (!text) {
        status = 'error'
        error = { code: 'provider_error', message: 'The model returned an empty answer. Please try again.' }
      }
    }
    final = persist(core, ctx, assistantId, { text, status, error, result })
    if (error) ctx.emit({ type: 'error', code: error.code, message: error.message, retryable: error.code !== 'budget_exceeded' })
    ctx.emit({ type: 'usage', usage: final.usage! })
    ctx.emit({ type: 'done', message: final })
    core.hub.setStatus(ctx.runId, status === 'complete' ? 'done' : status === 'stopped' ? 'stopped' : 'error')
  } catch (err) {
    const e = toBrainError(err)
    const stopped = e.code === 'cancelled' || ctx.signal.aborted
    if (!(err instanceof BrainError)) console.error('turn failed', err)
    final = persist(core, ctx, assistantId, {
      text: ctx.state.streamedText,
      status: stopped ? 'stopped' : 'error',
      error: stopped ? undefined : { code: e.code, message: e.message },
      result,
    })
    if (!stopped) ctx.emit({ type: 'error', code: e.code, message: e.message, retryable: e.retryable })
    ctx.emit({ type: 'done', message: final })
    core.hub.setStatus(ctx.runId, stopped ? 'stopped' : 'error')
  }

  // Background learning (memory, title, style). Never fails the turn; the stream stays open briefly so the
  // client can still receive 'title' / 'memory' events, then closes.
  try {
    if (final?.status === 'complete' && plan && input) {
      const after = core.harness.hooks.afterTurn(
        { conversationId, userMessage: getMessage(db, userMsg.id)!, assistantMessage: final, plan, transcript: result?.transcript ?? [] },
        ctx,
      )
      await Promise.race([after, new Promise((r) => setTimeout(r, AFTER_TURN_TIMEOUT_MS))])
    }
  } catch (err) {
    console.error('afterTurn failed', err)
  } finally {
    core.hub.finish(ctx.runId)
  }
}

function budgetMessage(ctx: CoreRunContext): string {
  try {
    ctx.state.ledger.check()
  } catch (err) {
    if (err instanceof BrainError) return err.message
  }
  return 'The AI budget for this task was reached.'
}

function persist(
  core: BrainCore,
  ctx: CoreRunContext,
  assistantId: Id,
  out: { text: string; status: Message['status']; error?: { code: ErrorCode; message: string }; result?: LoopResult },
): Message {
  const r = out.result
  const usage: Usage = {
    inputTokens: r?.usage.inputTokens ?? 0,
    outputTokens: r?.usage.outputTokens ?? 0,
    // The whole turn's cost (router, compaction, critic and tools included), not only the final call.
    costUsd: Math.round(ctx.state.ledger.spent * 1e6) / 1e6,
  }
  if (r?.usage.reasoningTokens) usage.reasoningTokens = r.usage.reasoningTokens
  if (r?.usage.cachedTokens) usage.cachedTokens = r.usage.cachedTokens
  const images = (r?.imageIds ?? []).map((id) => getAttachment(core.db, id)).filter((a): a is Attachment => !!a)
  const steps = [...ctx.state.steps.values()].map((s) =>
    s.status === 'running' || s.status === 'waiting' ? { ...s, status: out.status === 'stopped' ? ('skipped' as const) : ('error' as const), endedAt: Date.now() } : s,
  )
  const patch: Partial<Message> = {
    text: out.text,
    status: out.status,
    usage,
    steps,
    citations: r?.citations,
    artifacts: r?.artifacts,
    images,
    model: r?.model,
    error: out.error,
  }
  if (r?.reasoning) patch.reasoning = r.reasoning
  updateMessage(core.db, assistantId, patch)
  return getMessage(core.db, assistantId)!
}

/** After a restart: close runs that were cut off, keeping the partial answer the owner already saw. */
export function recoverInterruptedRuns(core: BrainCore): number {
  const orphans = core.hub.orphans()
  for (const run of orphans) {
    core.hub.adopt(run.id, run.kind)
    const message = 'The Brain restarted while working on this. Tap retry to run it again.'
    if (run.kind === 'chat' && run.assistant_message_id) {
      let text = ''
      for (const e of core.hub.events(run.id)) {
        if (e.type === 'text') text += e.delta
        else if (e.type === 'replace') text = e.text
      }
      updateMessage(core.db, run.assistant_message_id, { text, status: 'error', error: { code: 'internal', message } })
      core.hub.emit(run.id, { type: 'error', code: 'internal', message, retryable: true })
      const msg = getMessage(core.db, run.assistant_message_id)
      if (msg) core.hub.emit(run.id, { type: 'done', message: msg })
    } else {
      core.hub.emit(run.id, { type: 'error', code: 'internal', message, retryable: true })
    }
    core.hub.finish(run.id, 'error')
  }
  core.desk.expireOrphans()
  return orphans.length
}
