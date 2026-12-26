/** Execute the user's explicit research turn without giving public tools any history. */
import type { LoopResult, RunContext, TurnInput, TurnPlan } from '../contracts'
import { badRequest } from '../core/util'
import { COUNCIL_UNAVAILABLE } from '../core/generation'
import { evidenceTranscript, runResearch } from './research'

export async function runDelegated(input: TurnInput, plan: TurnPlan, ctx: RunContext): Promise<LoopResult> {
  if (plan.delegate === 'council' || input.options.council?.length) throw badRequest(COUNCIL_UNAVAILABLE)
  ctx.webOff = input.options.webSearch === 'off' || (input.options.webSearch === 'auto' && ctx.settings().webSearchDefault === 'off')
  ctx.hasAttachments = !!input.attachments?.length
  const depth = plan.effort === 'deep' ? 'deep' : plan.effort === 'quick' ? 'quick' : 'standard'
  const out = await runResearch(ctx, {
    question: input.userText,
    depth,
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
