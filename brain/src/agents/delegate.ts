/** TurnPlan.delegate handler: a chat turn answered by deep research or by the council. */
import type { ChatMessage, ContentPart, LoopResult, RunContext, TurnInput, TurnPlan } from '../contracts'
import { attachmentToContent } from '../core/api'
import { normalizeCouncil, runCouncil, shortModel } from './council'
import { clip } from './lib/ctx'
import { evidenceTranscript, runResearch } from './research'

const HISTORY_TURNS = 16

/** Branch history → chat messages (the last user message carries its attachments). */
export async function historyToMessages(input: TurnInput, ctx: RunContext): Promise<ChatMessage[]> {
  const out: ChatMessage[] = []
  if (input.summary) out.push({ role: 'system', content: `Summary of the earlier conversation:\n${input.summary}` })
  const recent = input.history.slice(-HISTORY_TURNS)
  for (let i = 0; i < recent.length; i++) {
    const m = recent[i]
    if (!m || !m.text) continue
    const isLast = i === recent.length - 1
    if (m.role === 'assistant') {
      out.push({ role: 'assistant', content: m.text })
      continue
    }
    const atts = isLast ? (input.attachments ?? m.attachments ?? []) : []
    if (!atts.length) {
      out.push({ role: 'user', content: m.text })
      continue
    }
    const parts: ContentPart[] = [{ type: 'text', text: m.text }]
    for (const a of atts) {
      try {
        parts.push(await attachmentToContent(ctx, a))
      } catch (err) {
        parts.push({ type: 'text', text: `(attachment ${a.name} could not be read: ${err instanceof Error ? err.message : err})` })
      }
    }
    out.push({ role: 'user', content: parts })
  }
  // make sure the turn ends with the new question even if history didn't include it yet
  const last = out[out.length - 1]
  if (!last || last.role !== 'user') out.push({ role: 'user', content: input.userText })
  return out
}

function conversationDigest(input: TurnInput): string | undefined {
  const prior = input.history.slice(0, -1).slice(-6)
  if (!prior.length) return input.summary
  const lines = prior.map((m) => `${m.role === 'user' ? 'Owner' : 'Assistant'}: ${clip(m.text.replace(/\s+/g, ' '), 400)}`)
  return [input.summary, ...lines].filter(Boolean).join('\n')
}

export async function runDelegated(input: TurnInput, plan: TurnPlan, ctx: RunContext): Promise<LoopResult> {
  const s = ctx.settings()
  if (plan.delegate === 'council') {
    const models = normalizeCouncil(plan.council ?? input.options.council, [plan.model, s.routing.chat, s.routing.research, s.criticModel])
    const messages = [...plan.system, ...(await historyToMessages(input, ctx))]
    const judgeModel = plan.model && plan.model !== 'auto' ? plan.model : s.routing.chat
    const out = await runCouncil(ctx, { messages, question: input.userText, models, judgeModel, stream: true })
    return {
      text: out.text,
      citations: [],
      artifacts: [],
      imageIds: [],
      usage: out.usage,
      model: out.model,
      steps: out.steps,
      finishReason: 'stop',
      // member answers as tool messages: the verifier can see what each model said
      transcript: [
        ...messages,
        { role: 'assistant', content: null, tool_calls: out.answers.map((a, i) => ({ id: `council_${i + 1}`, type: 'function' as const, function: { name: 'council_member', arguments: JSON.stringify({ model: a.model }) } })) },
        ...out.answers.map((a, i): ChatMessage => ({ role: 'tool', tool_call_id: `council_${i + 1}`, content: a.error ? `(${shortModel(a.model)} failed: ${a.error})` : clip(a.text, 3000) })),
        { role: 'assistant', content: out.text },
      ],
    }
  }

  const depth = plan.effort === 'deep' ? 'deep' : plan.effort === 'quick' ? 'quick' : 'standard'
  const out = await runResearch(ctx, {
    question: input.userText,
    depth,
    conversation: conversationDigest(input),
    system: plan.system,
    stream: true,
  })
  return {
    text: out.text,
    citations: out.citations,
    artifacts: [],
    imageIds: [],
    usage: out.usage,
    model: out.model,
    steps: out.steps,
    finishReason: 'stop',
    transcript: [...plan.system, { role: 'user', content: input.userText }, ...evidenceTranscript(out), { role: 'assistant', content: out.text }],
  }
}
