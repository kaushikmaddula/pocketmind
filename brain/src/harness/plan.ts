/** planTurn: route the turn, pick memories, and assemble the system messages. */
import type { Memory } from '../../../shared/protocol'
import type { RunContext, TurnInput, TurnPlan } from '../contracts'
import { warn } from './helper'
import { embedSafe } from './memory/embed'
import { retrieve } from './memory/retrieve'
import { INTERVIEW_PERSONA } from './profile'
import { buildSystemMessages, promptSettings } from './prompt'
import { classify, isTrivial, mapRoute, trivialRoute, type RouteDecision } from './router'
import { getProfile, getStyle, isInterviewConversation } from './state'
import { clip } from './text'

/**
 * Fields core may add to TurnInput (requested contract addition): the active assistant and project, resolved by core
 * from the agents module's tables. Read when present; harmless when absent.
 */
export interface TurnContextExtras {
  assistant?: { name: string; instructions: string; memory?: boolean }
  project?: { name: string; instructions?: string }
}

type Input = TurnInput & TurnContextExtras

const RECENT_TURNS = 4

/** The last few turns before the new message, as one text (the weaker retrieval signal). */
export function recentContext(input: Pick<TurnInput, 'history'>): string {
  return input.history
    .slice(0, -1)
    .slice(-RECENT_TURNS)
    .map((m) => clip(m.text, 500))
    .join('\n')
}

async function recallMemories(input: Input, ctx: RunContext): Promise<Memory[]> {
  const context = recentContext(input)
  const [message, contextVec] = await embedSafe(ctx.models, context ? [input.userText, context] : [input.userText])
  const { memories, relevantCount } = retrieve(
    ctx.db,
    { text: `${input.userText}\n${context}`, ...(message ? { message } : {}), ...(contextVec ? { context: contextVec } : {}) },
    ctx.now().getTime(),
  )
  if (memories.length) {
    try {
      const step = ctx.step('memory', `Recalled ${memories.length} ${memories.length === 1 ? 'memory' : 'memories'}`, { name: 'memory' })
      step.done(memories.map((m) => `- ${m.text}`).join('\n') + (relevantCount < memories.length ? `\n\n${memories.length - relevantCount} always-on (pinned or instructions)` : ''))
    } catch {
      // steps are cosmetic
    }
  }
  return memories
}

/** Adjusts the route to what the chosen model can do (reasoning support, image input). */
async function fitModel(route: RouteDecision, input: Input, ctx: RunContext): Promise<RouteDecision> {
  try {
    const info = await ctx.models.getModel(route.model)
    if (!info) return route
    const out = { ...route }
    if (out.reasoning && !info.supportsReasoning) delete out.reasoning
    const explicit = input.options.model && input.options.model !== 'auto'
    if (!explicit && input.attachments?.some((a) => a.kind === 'image') && !info.inputModalities.includes('image')) {
      out.model = ctx.settings().routing.vision
    }
    return out
  } catch {
    return route
  }
}

export async function planTurn(input: Input, ctx: RunContext): Promise<TurnPlan> {
  const s = ctx.settings()
  const now = ctx.now()
  const available = ctx.tools().map((t) => t.name)

  if (isInterviewConversation(ctx, input.conversationId)) return interviewPlan(input, ctx, available)

  const trivial = isTrivial(input.userText) && !input.attachments?.length
  const memoryAllowed = !ctx.incognito && s.memoryEnabled && input.assistant?.memory !== false

  const routeP: Promise<RouteDecision> = trivial
    ? Promise.resolve(trivialRoute(input, s))
    : classify(input, ctx).then(({ classification }) => mapRoute(input, classification, { settings: s, available, incognito: ctx.incognito }))
  const memoriesP: Promise<Memory[]> =
    memoryAllowed && !trivial
      ? recallMemories(input, ctx).catch((err) => {
          warn('memory recall', err)
          return []
        })
      : Promise.resolve([])
  const [rawRoute, memories] = await Promise.all([routeP, memoriesP])
  const route = await fitModel(rawRoute, input, ctx)

  const system = buildSystemMessages({
    now,
    settings: promptSettings(s),
    profile: getProfile(ctx),
    style: getStyle(ctx),
    memories,
    // input.summary is not repeated here: core appends it as its own system message after plan.system
    ...(input.instructions ? { instructions: input.instructions } : {}),
    ...(input.assistant ? { assistant: input.assistant } : {}),
    ...(input.project ? { project: input.project } : {}),
    turn: { taskType: route.taskType, effort: route.effort, tools: route.tools, freshFacts: route.freshFacts, notes: route.notes },
  })

  const plan: TurnPlan = {
    model: route.model,
    fallbacks: route.fallbacks,
    effort: route.effort,
    system,
    tools: route.tools,
    maxTokens: route.maxTokens,
    verify: route.verify,
    reason: route.reason,
    taskType: route.taskType,
  }
  if (route.reasoning) plan.reasoning = route.reasoning
  if (route.plugins) plan.plugins = route.plugins
  if (route.delegate) plan.delegate = route.delegate
  if (route.council) plan.council = route.council
  return plan
}

function interviewPlan(input: Input, ctx: RunContext, available: string[]): TurnPlan {
  const s = ctx.settings()
  const explicit = input.options.model && input.options.model !== 'auto' ? input.options.model : undefined
  const model = explicit ?? s.routing.chat
  return {
    model,
    fallbacks: [s.routing.quick].filter((m) => m && m !== model),
    effort: 'balanced',
    system: buildSystemMessages({ now: ctx.now(), settings: promptSettings(s), profile: getProfile(ctx), persona: INTERVIEW_PERSONA }),
    tools: ['update_profile', 'remember'].filter((t) => available.includes(t)),
    maxTokens: 1500,
    verify: false,
    reason: 'About-me interview',
    taskType: 'chat',
  }
}
