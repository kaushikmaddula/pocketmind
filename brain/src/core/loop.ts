/**
 * The generic tool-calling loop: stream the model → run the tool calls it asks for (in parallel, each as a step,
 * draft/act tools gated by the owner's approval) → feed results back → repeat until it answers or maxSteps.
 * Budget and stop are "clean": the loop returns what it has with finishReason 'budget_exceeded' / 'cancelled'.
 */
import type { Artifact, Citation, Id, Usage } from '../../../shared/protocol'
import {
  BrainError,
  type ChatMessage,
  type LoopOptions,
  type LoopResult,
  type RunContext,
  type Tool,
  type ToolCall,
  type ToolResult,
  type ToolSpec,
} from '../contracts'
import { GENERATION_MODEL } from './generation'
import { ground } from './web'
import { getAttachment, saveAttachment } from './attachments'
import { parseDataUrl, parseJson, isObj, truncate } from './util'

const DEFAULT_MAX_STEPS = 12
const MAX_TOOL_RESULT_CHARS = 16_000
const CONTINUE = 'Your answer was cut off. Continue from the exact character where it stopped. Do not repeat, restart or comment on anything.'

/** Optional hook core attaches to its RunContexts so the loop can close approvals after the tool ran. */
export interface LoopHooks {
  completeApproval?(approvalId: Id, ok: boolean, result: string): void
}
export const LOOP_HOOKS = Symbol.for('pocketmind.loopHooks')

export function toolSpec(t: Tool): ToolSpec {
  return { type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }
}

function addUsage(total: Usage, u: Usage): void {
  total.inputTokens += u.inputTokens || 0
  total.outputTokens += u.outputTokens || 0
  total.costUsd += u.costUsd || 0
  if (u.reasoningTokens) total.reasoningTokens = (total.reasoningTokens ?? 0) + u.reasoningTokens
  if (u.cachedTokens) total.cachedTokens = (total.cachedTokens ?? 0) + u.cachedTokens
}

function mergeCitations(into: Citation[], more: Citation[] | undefined): boolean {
  let changed = false
  for (const c of more ?? []) {
    if (!into.some((x) => x.url === c.url)) {
      into.push(c)
      changed = true
    }
  }
  return changed
}

/** Markdown preview of a tool call for the approval card when the tool has no preview(). */
export function defaultPreview(tool: Tool, args: Record<string, unknown>): string {
  const lines = Object.entries(args).map(([k, v]) => {
    const text = typeof v === 'string' ? v : JSON.stringify(v)
    return text.includes('\n') ? `**${k}:**\n\n${text}` : `**${k}:** ${text}`
  })
  return `${tool.description.split('\n')[0]}\n\n${lines.join('\n') || '_(no arguments)_'}`
}

function defaultEditable(args: Record<string, unknown>): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(args)) if (typeof v === 'string') out[k] = v
  return Object.keys(out).length ? out : undefined
}

function parseArgs(call: ToolCall): Record<string, unknown> | string {
  const raw = call.function.arguments?.trim() || '{}'
  const parsed = parseJson(raw)
  if (isObj(parsed)) return parsed
  return `Invalid JSON arguments for ${call.function.name}: ${raw.slice(0, 200)}`
}

interface CallOutcome {
  message: ChatMessage
  result?: ToolResult
}

async function runToolCall(ctx: RunContext, opts: LoopOptions, tools: Map<string, Tool>, call: ToolCall): Promise<CallOutcome> {
  const reply = (content: string): ChatMessage => ({ role: 'tool', tool_call_id: call.id, content: truncate(content, MAX_TOOL_RESULT_CHARS) })
  const tool = tools.get(call.function.name)
  if (!tool) return { message: reply(`Error: there is no tool named ${call.function.name}.`) }
  const parsed = parseArgs(call)
  const title = (() => {
    try {
      return typeof parsed === 'string' ? `Using ${tool.name}` : (tool.title?.(parsed) ?? `Using ${tool.name}`)
    } catch {
      return `Using ${tool.name}`
    }
  })()
  const step = ctx.step('tool', title, { name: tool.name, parentId: opts.parentStepId })
  if (typeof parsed === 'string') {
    step.fail(parsed)
    return { message: reply(`Error: ${parsed}. Call the tool again with a valid JSON object.`) }
  }
  let args = parsed
  let approvalId: Id | undefined
  if (tool.risk !== 'read') {
    const preview = (() => {
      try {
        return tool.preview?.(args) ?? defaultPreview(tool, args)
      } catch {
        return defaultPreview(tool, args)
      }
    })()
    step.update({ status: 'waiting', detail: 'Waiting for your approval' })
    const decision = await ctx.requestApproval({
      tool: tool.name,
      title,
      preview,
      risk: tool.risk,
      editable: tool.editable ? tool.editable(args) : tool.risk === 'draft' ? defaultEditable(args) : undefined,
    })
    approvalId = decision.approval.id
    if (!decision.approved) {
      const why = decision.approval.status === 'expired' ? 'expired before the owner answered' : 'was rejected by the owner'
      step.update({ status: 'skipped', detail: `Not done: approval ${why}` })
      return { message: reply(`The owner did not approve this action (${why}). Do not retry it; tell the owner what you would have done.`) }
    }
    if (decision.edits && Object.keys(decision.edits).length) args = { ...args, ...decision.edits }
    step.update({ status: 'running', detail: 'Approved' })
  }
  const hooks = (ctx as unknown as Record<symbol, LoopHooks | undefined>)[LOOP_HOOKS]
  try {
    const result = await tool.run(args, ctx)
    const display = result.display ?? truncate(result.content, 600)
    if (result.isError) step.fail(display)
    else step.done(display)
    if (approvalId) hooks?.completeApproval?.(approvalId, !result.isError, truncate(result.content, 2000))
    return { message: reply(result.content || '(no output)'), result }
  } catch (err) {
    if (err instanceof BrainError && (err.code === 'cancelled' || err.code === 'budget_exceeded')) {
      step.fail(err.message)
      throw err
    }
    const msg = err instanceof Error ? err.message : String(err)
    step.fail(msg)
    if (approvalId) hooks?.completeApproval?.(approvalId, false, msg)
    return { message: reply(`Error running ${tool.name}: ${msg}`), result: { content: msg, isError: true } }
  }
}

export async function runAgentLoopImpl(ctx: RunContext, opts: LoopOptions): Promise<LoopResult> {
  let maxSteps = Math.max(1, opts.maxSteps ?? DEFAULT_MAX_STEPS)
  const transcript: ChatMessage[] = [...opts.messages]
  const usage: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
  const citations: Citation[] = []
  const artifacts: Artifact[] = []
  const imageIds: Id[] = []
  let text = ''
  let reasoning = ''
  let model = GENERATION_MODEL as string
  let finishReason = 'stop'
  let steps = 0
  // The owner's answer gets one repair: a retry without thinking if it came back blank, or a continuation if cut off.
  let repaired = false
  /** the cut-off answer being continued */
  let partial = ''
  /** text of the model call in progress, kept if the run stops half way */
  let turnText = ''

  const emitImages = async (ids: Id[]) => {
    for (const id of ids) {
      if (!imageIds.includes(id)) imageIds.push(id)
      const att = opts.streamToOwner ? getAttachment(ctx.db, id) : undefined
      if (att) ctx.emit({ type: 'image', image: att })
    }
  }

  try {
    if (ctx.signal.aborted) throw new BrainError('cancelled', 'Stopped', false, 499)
    const { evidence, query, tools: enabled, notice, failure } = await ground(ctx, opts)
    const tools = new Map(enabled.map((t) => [t.name, t]))
    const specs = enabled.map(toolSpec)
    if (evidence) {
      const id = 'exa_seed'
      transcript.push(
        { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'web_search', arguments: JSON.stringify({ query }) } }] },
        { role: 'tool', tool_call_id: id, content: evidence.content },
      )
      if (mergeCitations(citations, evidence.citations) && opts.streamToOwner) ctx.emit({ type: 'citations', citations: [...citations] })
    } else if (notice) {
      const firstTurn = transcript.findIndex((m) => m.role !== 'system')
      transcript.splice(firstTurn < 0 ? transcript.length : firstTurn, 0, {
        role: 'system', content: notice + ' Never claim to have verified information online. Disclose this limitation for factual requests.',
      })
      if (failure) {
        text = notice + '\n\n'
        if (opts.streamToOwner) ctx.emit({ type: 'text', delta: text })
      }
    }
    while (steps < maxSteps) {
      if (ctx.signal.aborted) {
        finishReason = 'cancelled'
        break
      }
      steps++
      const last = steps === maxSteps
      turnText = ''
      let turnReasoning = ''
      let reasoningDetails: unknown[] | undefined
      const calls: ToolCall[] = []
      let callFinish = 'stop'
      for await (const chunk of ctx.models.stream({
        model: GENERATION_MODEL,
        messages: partial ? [...transcript, { role: 'assistant', content: partial }, { role: 'user', content: CONTINUE }] : transcript,
        tools: specs.length ? specs : undefined,
        // Last allowed round: tools stay declared (history references them) but the model must answer.
        toolChoice: specs.length ? (last || partial ? 'none' : 'auto') : undefined,
        reasoning: repaired ? { enabled: false } : opts.reasoning,
        maxTokens: opts.maxTokens,
        temperature: opts.temperature,
        plugins: opts.plugins,
        feature: opts.feature,
        signal: ctx.signal,
      })) {
        switch (chunk.type) {
          case 'text':
            turnText += chunk.delta
            if (opts.streamToOwner) ctx.emit({ type: 'text', delta: chunk.delta })
            break
          case 'reasoning':
            turnReasoning += chunk.delta
            if (opts.streamToOwner) ctx.emit({ type: 'reasoning', delta: chunk.delta })
            break
          case 'tool_call':
            calls.push(chunk.call)
            break
          case 'citations':
            if (opts.onlineQuery === undefined && !opts.webOff && mergeCitations(citations, chunk.citations) && opts.streamToOwner) ctx.emit({ type: 'citations', citations: [...citations] })
            break
          case 'images': {
            const ids: Id[] = []
            for (const url of chunk.dataUrls) {
              const parsed = parseDataUrl(url)
              if (!parsed) continue
              const ext = parsed.mime.split('/')[1] ?? 'png'
              const att = await saveAttachment(ctx.db, ctx.files, parsed.bytes, parsed.mime, `image-${Date.now()}.${ext}`)
              ids.push(att.id)
            }
            await emitImages(ids)
            break
          }
          case 'usage':
            addUsage(usage, chunk.usage)
            model = chunk.model
            break
          case 'finish':
            callFinish = chunk.reason
            reasoningDetails = chunk.reasoningDetails
            break
        }
      }
      if (turnReasoning) reasoning += (reasoning ? '\n\n' : '') + turnReasoning
      if (opts.streamToOwner && !repaired && !calls.length && !imageIds.length) {
        const blank = !turnText.trim() && (callFinish === 'length' || (callFinish === 'stop' && !text.trim()))
        if (blank || callFinish === 'length') {
          repaired = true
          maxSteps++
          if (!blank) {
            partial = turnText
            text += turnText
          }
          turnText = ''
          continue
        }
      }
      const assistant: ChatMessage = { role: 'assistant', content: partial + turnText || null }
      if (calls.length) assistant.tool_calls = calls
      if (reasoningDetails?.length) assistant.reasoning_details = reasoningDetails
      transcript.push(assistant)
      if (!calls.length) {
        text += turnText
        turnText = ''
        finishReason = callFinish
        break
      }
      // Text the model wrote before calling tools is part of the visible answer ("Let me check…").
      if (turnText) text += turnText.endsWith('\n') ? turnText : `${turnText}\n\n`
      turnText = ''
      const outcomes = await Promise.all(calls.map((c) => runToolCall(ctx, opts, tools, c)))
      for (const o of outcomes) {
        transcript.push(o.message)
        if (!o.result) continue
        if (mergeCitations(citations, o.result.citations) && opts.streamToOwner) ctx.emit({ type: 'citations', citations: [...citations] })
        for (const a of o.result.artifacts ?? []) {
          const i = artifacts.findIndex((x) => x.id === a.id)
          if (i >= 0) artifacts[i] = a
          else artifacts.push(a)
          if (opts.streamToOwner) ctx.emit({ type: 'artifact', artifact: a })
        }
        if (o.result.imageIds?.length) await emitImages(o.result.imageIds)
      }
      finishReason = 'tool_calls'
      if (last) finishReason = 'max_steps'
    }
  } catch (err) {
    text += turnText
    if (err instanceof BrainError && err.code === 'budget_exceeded') finishReason = 'budget_exceeded'
    else if (ctx.signal.aborted || (err instanceof BrainError && err.code === 'cancelled')) finishReason = 'cancelled'
    // The continuation failed: what was already written is still worth keeping.
    else if (partial) finishReason = 'length'
    else throw err
  }
  const result: LoopResult = { text, citations, artifacts, imageIds, usage, model, steps, finishReason, transcript }
  if (reasoning) result.reasoning = reasoning
  return result
}
