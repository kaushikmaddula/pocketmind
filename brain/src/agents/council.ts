/**
 * Council: 2–4 models answer the same turn in parallel (one step each), then a judge writes the single best answer
 * and lists only the real disagreements. The judge's answer streams to the owner.
 */
import type { Id } from '../../../shared/protocol'
import type { ChatMessage, ModelResult, RunContext, Usage } from '../contracts'
import { addUsage, charge, clip, emptyUsage, errorMessage } from './lib/ctx'

export interface CouncilOptions {
  /** full prompt for the members: system + history ending with the user's message */
  messages: ChatMessage[]
  question: string
  models: string[]
  judgeModel: string
  stream: boolean
  parentStepId?: Id
  maxTokens?: number
}

export interface CouncilMemberAnswer {
  model: string
  text: string
  error?: string
  costUsd: number
}

export interface CouncilOutcome {
  text: string
  answers: CouncilMemberAnswer[]
  usage: Usage
  model: string
  steps: number
}

export const shortModel = (id: string) => id.split('/').pop()?.replace(/:.*$/, '') ?? id

export function normalizeCouncil(models: string[] | undefined, fallback: string[]): string[] {
  const list = [...new Set((models ?? []).filter((m) => typeof m === 'string' && m.trim() && m !== 'auto'))]
  for (const m of fallback) if (list.length < 2 && m && !list.includes(m)) list.push(m)
  return list.slice(0, 4)
}

export function judgePrompt(question: string, answers: CouncilMemberAnswer[]): string {
  const labelled = answers
    .filter((a) => !a.error && a.text.trim())
    .map((a, i) => `## Answer ${String.fromCharCode(65 + i)} (${shortModel(a.model)})\n${clip(a.text, 12_000)}`)
    .join('\n\n')
  return [
    `# The owner asked\n${question}`,
    `# Answers from the council\n${labelled}`,
    '# Your job',
    '1. Write the single best answer to the owner: take the most correct, specific and useful parts of each answer, fix anything wrong, and drop padding. Write it as your own answer (do not say "Answer A says").',
    '2. Then add a final section "**Where the models disagreed**" listing only substantive disagreements (facts, numbers, recommendations, risks), each as: the point, who said what (by model name), and which view you went with and why. If they agree on the substance, write one line saying so.',
  ].join('\n\n')
}

export async function runCouncil(ctx: RunContext, opts: CouncilOptions): Promise<CouncilOutcome> {
  let usage = emptyUsage()
  const group = ctx.step('agent', `Asking ${opts.models.length} models in parallel`, { name: 'council', parentId: opts.parentStepId })

  const answers = await Promise.all(
    opts.models.map(async (model): Promise<CouncilMemberAnswer> => {
      const step = ctx.step('agent', `Answer from ${shortModel(model)}`, { name: 'council', parentId: group.id, model })
      try {
        const r: ModelResult = await ctx.models.complete({
          model,
          messages: opts.messages,
          feature: 'council',
          maxTokens: opts.maxTokens ?? 3000,
          signal: ctx.signal,
        })
        charge(ctx, 'council', r)
        usage = addUsage(usage, r.usage)
        step.update({ costUsd: r.usage.costUsd, model: r.model || model })
        step.done(clip(r.text, 500))
        return { model: r.model || model, text: r.text, costUsd: r.usage.costUsd }
      } catch (err) {
        if (ctx.signal.aborted) throw err
        step.fail(errorMessage(err))
        return { model, text: '', error: errorMessage(err), costUsd: 0 }
      }
    }),
  )
  const good = answers.filter((a) => !a.error && a.text.trim())
  group.update({ costUsd: answers.reduce((s, a) => s + a.costUsd, 0) })
  if (!good.length) {
    group.fail('Every council model failed')
    throw new Error(`Council failed: ${answers.map((a) => `${shortModel(a.model)}: ${a.error}`).join('; ')}`)
  }
  group.done(`${good.length}/${answers.length} answered`)

  // a single surviving answer needs no judge
  if (good.length === 1) {
    const only = good[0] as CouncilMemberAnswer
    const text = `${only.text}\n\n*Only ${shortModel(only.model)} answered; the other council models failed.*`
    if (opts.stream) ctx.emit({ type: 'text', delta: text })
    return { text, answers, usage, model: only.model, steps: answers.length }
  }

  const judge = ctx.step('check', 'Judge merging the best answer', { name: 'judge', parentId: opts.parentStepId, model: opts.judgeModel })
  const system = opts.messages.filter((m) => m.role === 'system')
  let text = ''
  let judgeModel = opts.judgeModel
  let judgeUsage: Usage | undefined
  for await (const chunk of ctx.models.stream({
    model: opts.judgeModel,
    messages: [
      ...system,
      { role: 'system', content: 'You are the judge of a council of AI models. You answer the owner directly.' },
      { role: 'user', content: judgePrompt(opts.question, good) },
    ],
    feature: 'council',
    maxTokens: 6000,
    signal: ctx.signal,
  })) {
    if (chunk.type === 'text') {
      text += chunk.delta
      if (opts.stream) ctx.emit({ type: 'text', delta: chunk.delta })
    } else if (chunk.type === 'usage') {
      judgeUsage = chunk.usage
      judgeModel = chunk.model || judgeModel
    }
  }
  if (judgeUsage) {
    usage = addUsage(usage, judgeUsage)
    charge(ctx, 'council', { model: judgeModel, usage: judgeUsage })
  }
  judge.update({ costUsd: judgeUsage?.costUsd })
  judge.done(`Merged ${good.length} answers`)
  return { text, answers, usage, model: judgeModel, steps: answers.length + 1 }
}
