/** Fake core API (vi.mock target). Must not import src modules: the mock factory would deadlock on the cycle. */
import type { ChatMessage, Db, LoopOptions, LoopResult, RunContext, Usage } from '../../../src/contracts'
import type { Citation, Message } from '../../../../shared/protocol'

export const memMessages: Message[] = []

/** A loop with the same contract as core's runAgentLoop: model ↔ tools until the model stops calling tools. */
export async function thinLoop(ctx: RunContext, opts: LoopOptions): Promise<LoopResult> {
  const messages: ChatMessage[] = [...opts.messages]
  let total: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
  const citations: Citation[] = []
  const max = opts.maxSteps ?? 12
  let text = ''
  let model = opts.model
  let steps = 0
  const specs = opts.tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }))
  for (let i = 0; i < max; i++) {
    const last = i === max - 1
    const r = await ctx.models.complete({
      model: opts.model,
      messages,
      tools: specs.length ? specs : undefined,
      toolChoice: specs.length && last ? 'none' : undefined,
      feature: opts.feature,
      plugins: opts.plugins,
      maxTokens: opts.maxTokens,
      signal: ctx.signal,
    })
    steps++
    model = r.model || model
    total = { inputTokens: total.inputTokens + r.usage.inputTokens, outputTokens: total.outputTokens + r.usage.outputTokens, costUsd: total.costUsd + r.usage.costUsd }
    ctx.chargeUsage(opts.feature, r.model, r.usage)
    citations.push(...r.citations)
    if (!r.toolCalls.length || last) {
      text = r.text
      if (opts.streamToOwner && text) ctx.emit({ type: 'text', delta: text })
      break
    }
    messages.push({ role: 'assistant', content: r.text || null, tool_calls: r.toolCalls })
    for (const call of r.toolCalls) {
      const tool = opts.tools.find((t) => t.name === call.function.name)
      let args: Record<string, unknown> = {}
      try {
        args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>
      } catch {
        /* model sent bad JSON */
      }
      const step = ctx.step('tool', tool?.title?.(args) ?? call.function.name, { name: call.function.name, parentId: opts.parentStepId })
      let content: string
      if (!tool) content = `Unknown tool ${call.function.name}`
      else {
        try {
          const res = await tool.run(args, ctx)
          content = res.content
          citations.push(...(res.citations ?? []))
          step.done(res.display ?? content.slice(0, 200))
        } catch (err) {
          content = `Error: ${err instanceof Error ? err.message : String(err)}`
          step.fail(content)
        }
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content })
    }
  }
  return { text, citations, artifacts: [], imageIds: [], usage: total, model, steps, finishReason: 'stop', transcript: [...messages, { role: 'assistant', content: text }] }
}

let idSeq = 0
export const fakeCore = {
  runAgentLoop: thinLoop,
  newId: () => `id${(++idSeq).toString().padStart(6, '0')}`,
  appendMessage: (_db: Db, msg: Omit<Message, 'id' | 'createdAt'> & { id?: string; createdAt?: number }): Message => {
    const m = { ...msg, id: msg.id ?? `msg-${++idSeq}`, createdAt: msg.createdAt ?? Date.now() } as Message
    memMessages.push(m)
    return m
  },
  getConversation: (_db: Db, id: string) => (id ? { id, title: 'x', createdAt: 0, updatedAt: 0 } : undefined),
  createConversation: (_db: Db, init: { title?: string }) => ({ id: `conv-${++idSeq}`, title: init.title ?? '', createdAt: 0, updatedAt: 0 }),
  listMessages: (_db: Db, conversationId: string) => memMessages.filter((m) => m.conversationId === conversationId),
  getMessage: () => undefined,
  updateMessage: () => {},
  searchMessages: () => [],
  getAttachment: () => undefined,
  attachmentToContent: async () => ({ type: 'text' as const, text: '(attachment)' }),
}

