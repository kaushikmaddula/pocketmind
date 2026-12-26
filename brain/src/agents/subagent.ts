/**
 * Subagents: one role preset + task → a silent runAgentLoop with its own model, tools, step budget and dollar cap.
 * Nested tool steps hang under the agent's step so the owner sees a tree ("Researcher → Searching…").
 */
import { GENERATION_MODEL } from '../core/generation'
import { webDisabled } from '../core/web'
import { BrainError, type AgentResult, type AgentSpec, type LoopResult, type RunContext } from '../contracts'
import { runAgentLoop } from '../core/api'
import { getAssistant } from './assistants'
import { CostMeter, clip, errorMessage, isAbort, meteredModels, withOverrides } from './lib/ctx'
import { ORCHESTRATION_TOOLS, ROLES, resolveTools, systemPromptFor } from './roles'

export interface RunAgentOptions {
  /** stream the agent's text to the run (background agent tasks); subagents inside a turn stay silent */
  stream?: boolean
  /** allow orchestration tools (spawn_agents, deep_research) — only for top-level agent tasks */
  allowOrchestration?: boolean
  /** step title override */
  title?: string
  /** Trusted planner angle or the owner's watch prompt, without scheduling instructions. */
  publicQuery?: string
}

export interface AgentRunResult extends AgentResult {
  loop?: LoopResult
  stopped?: 'budget' | 'error'
}

export async function runAgent(spec: AgentSpec, ctx: RunContext, opts: RunAgentOptions = {}): Promise<AgentRunResult> {
  const preset = ROLES[spec.role] ?? ROLES.custom
  const settings = ctx.settings()
  const assistant = spec.assistantId ? getAssistant(ctx.db, spec.assistantId) : undefined
  const model = GENERATION_MODEL
  const webOff = webDisabled(ctx)
  // Nested model-generated tasks can include memories or previous tool outputs. Share only the original seed.
  const onlineQuery = opts.publicQuery ?? ctx.webSession?.query ?? spec.task

  const toolNames = spec.tools ?? (assistant && assistant.tools.length ? assistant.tools : preset.tools)
  const tools = resolveTools(ctx.tools(), toolNames).filter((t) => opts.allowOrchestration || !ORCHESTRATION_TOOLS.has(t.name))
  const perTask = settings.budget?.perTaskUsd
  const cap = Math.min(spec.budgetUsd ?? preset.budgetUsd, perTask && perTask > 0 ? perTask : Number.POSITIVE_INFINITY)
  const maxSteps = Math.max(1, Math.min(spec.maxSteps ?? preset.maxSteps, 30))

  const label = assistant ? `${assistant.emoji} ${assistant.name}` : preset.label
  const step = ctx.step('agent', opts.title ?? `${label}: ${clip(spec.task.replace(/\s+/g, ' '), 80)}`, {
    name: spec.role,
    parentId: spec.parentStepId,
    model,
  })

  const stop = new AbortController()
  const meter = new CostMeter(cap, () => stop.abort(new BrainError('budget_exceeded', 'subagent budget reached')))
  const signal = AbortSignal.any([ctx.signal, stop.signal])
  let pending = 0
  const child = withOverrides(ctx, {
    models: meteredModels(ctx.models, meter),
    signal,
    webOff,
    reserveCost(usd) {
      if (meter.spent + pending + usd > cap) throw new BrainError('budget_exceeded', 'Not enough agent budget left for Exa.', false, 402)
      const release = ctx.reserveCost?.(usd)
      pending += usd
      return () => {
        pending -= usd
        release?.()
      }
    },
    chargeUsage(feature, name, usage) {
      ctx.chargeUsage(feature, name, usage)
      meter.add(usage.costUsd)
    },
  })

  const system = systemPromptFor(spec.role, settings, ctx.now(), assistant?.instructions)
  const user = spec.context ? `${spec.task}\n\n# Context\n${spec.context}` : spec.task

  const base: Omit<AgentRunResult, 'text' | 'costUsd' | 'citations' | 'artifacts'> = { role: spec.role, model, stepId: step.id }
  try {
    const loop = await runAgentLoop(child, {
      model,
      onlineQuery,
      webOff,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      tools,
      maxSteps,
      feature: `agent:${spec.role}`,
      streamToOwner: !!opts.stream,
      parentStepId: step.id,
      ...(spec.role === 'researcher' ? { reasoning: { enabled: false }, maxTokens: 1400 } : { maxTokens: 4000 }),
    })
    // core's loop stops "cleanly" (no throw) on budget/abort and reports it in finishReason
    if (loop.finishReason === 'cancelled' && ctx.signal.aborted) {
      step.fail('Stopped')
      throw new BrainError('cancelled', 'Stopped by the owner')
    }
    const overBudget = loop.finishReason === 'budget_exceeded' || (loop.finishReason === 'cancelled' && stop.signal.aborted)
    // Some models end a tool-heavy run with an empty message (seen live on a watch). The work is in the transcript,
    // so ask once more, tools declared but disabled, for the report.
    if (!overBudget && !loop.text.trim() && loop.transcript.some((m) => m.role === 'tool')) {
      const r = await child.models
        .complete({
          model,
          messages: [...loop.transcript.filter((m) => !(m.role === 'assistant' && !m.content && !m.tool_calls?.length)), { role: 'user', content: 'Stop using tools. Write your report now from what you found above, in the format you were given.' }],
          tools: tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } })),
          toolChoice: 'none',
          feature: `agent:${spec.role}`,
          ...(spec.role === 'researcher' ? { reasoning: { enabled: false } } : {}),
          maxTokens: spec.role === 'researcher' ? 1000 : 2500,
          signal,
        })
        .catch(() => undefined)
      if (r?.text.trim()) {
        loop.text = r.text
        loop.usage = { ...loop.usage, costUsd: (loop.usage?.costUsd ?? 0) + r.usage.costUsd }
      }
    }
    const costUsd = Math.max(meter.spent, loop.usage?.costUsd ?? 0)
    step.update({ costUsd, model: loop.model || model })
    if (overBudget) {
      step.fail(`Stopped at its $${cap.toFixed(2)} budget`)
      const partial = loop.text.trim()
      return {
        ...base,
        model: loop.model || model,
        text: partial ? `${partial}\n\n(${preset.label} stopped at its budget before finishing.)` : `(${preset.label} stopped: budget reached before finishing.)`,
        citations: loop.citations ?? [],
        artifacts: loop.artifacts ?? [],
        costUsd,
        loop,
        stopped: 'budget',
      }
    }
    step.done(clip(loop.text, 400))
    return { ...base, model: loop.model || model, text: loop.text, citations: loop.citations ?? [], artifacts: loop.artifacts ?? [], costUsd, loop }
  } catch (err) {
    if (ctx.signal.aborted) {
      step.fail('Stopped')
      throw err
    }
    const budget = meter.exceeded || (err instanceof BrainError && err.code === 'budget_exceeded') || (isAbort(err) && stop.signal.aborted)
    const message = budget ? `Stopped at its $${cap.toFixed(2)} budget` : errorMessage(err)
    step.update({ costUsd: meter.spent })
    step.fail(message)
    return {
      ...base,
      text: budget ? `(${preset.label} stopped: budget reached before finishing.)` : `(${preset.label} failed: ${message})`,
      citations: [],
      artifacts: [],
      costUsd: meter.spent,
      stopped: budget ? 'budget' : 'error',
    }
  }
}
