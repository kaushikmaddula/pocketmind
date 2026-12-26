/** planTurn: route the turn, pick memories, and assemble the system messages. */
import type { Memory } from '../../../shared/protocol'
import { BrainError, type RunContext, type TurnInput, type TurnPlan } from '../contracts'
import { planWithGraph } from './turn-graph'
import { embedSafe } from './memory/embed'
import { MEMORY_BUDGET_TOKENS, retrieve } from './memory/retrieve'
import { INTERVIEW_PERSONA } from './profile'
import { buildSystemMessages, promptSettings } from './prompt'
import { classify, isTrivial, mapRoute, trivialRoute, type RouteDecision } from './router'
import { getProfile, getStyle, isInterviewConversation } from './state'
import { clip } from './text'

const RECENT_TURNS = 4

/** The last few turns before the new message, as one text (the weaker retrieval signal). */
export function recentContext(input: Pick<TurnInput, 'history'>): string {
  return input.history
    .slice(0, -1)
    .slice(-RECENT_TURNS)
    .map((m) => clip(m.text, 500))
    .join('\n')
}

async function recallMemories(input: TurnInput, ctx: RunContext): Promise<Memory[]> {
  const context = recentContext(input)
  const [message, contextVec] = await embedSafe(ctx.models, context ? [input.userText, context] : [input.userText])
  const { memories, relevantCount } = retrieve(
    ctx.db,
    { text: `${input.userText}\n${context}`, ...(message ? { message } : {}), ...(contextVec ? { context: contextVec } : {}) },
    ctx.now().getTime(),
    MEMORY_BUDGET_TOKENS,
    input.options.projectId ?? null,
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
async function fitModel(route: RouteDecision, input: TurnInput, ctx: RunContext): Promise<RouteDecision> {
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

export async function planTurn(input: TurnInput, ctx: RunContext): Promise<TurnPlan> {
  const s = ctx.settings()
  const now = ctx.now()
  const memoryAllowed = !ctx.incognito && !ctx.memoryDisabled && s.memoryEnabled && input.assistant?.memory !== false
  const available = ctx.tools().map((t) => t.name).filter((name) => {
    if (!memoryAllowed && ['remember', 'forget_memory', 'recall_memory', 'search_chats', 'update_profile'].includes(name)) return false
    if (name === 'update_profile' && input.options.projectId) return false
    return true
  })

  if (!ctx.incognito && !ctx.memoryDisabled && !input.options.projectId && isInterviewConversation(ctx, input.conversationId)) return interviewPlan(input, ctx, available)

  const o = input.options
  if (o.research && o.webSearch !== 'off' && !available.includes('web_search')) {
    throw new BrainError('provider_error', 'Research needs Exa. Enable search in this assistant and configure EXA_API_KEY on the Brain.', false, 503)
  }
  const trivial = isTrivial(input.userText) && !input.attachments?.length && !o.research && !o.council?.length && !o.verify && o.webSearch !== 'on'
  const personal = memoryAllowed && !o.projectId
  return planWithGraph(ctx, {
    recallAllowed: memoryAllowed && !trivial,
    recall: () => recallMemories(input, ctx),
    async route() {
      const raw = trivial ? trivialRoute(input, s)
        : mapRoute(input, (await classify(input, ctx)).classification, { settings: s, available, incognito: !memoryAllowed })
      return fitModel(raw, input, ctx)
    },
    assemble: (route, memories) => assemblePlan(input, ctx, route, memories, personal, now),
  })
}

function assemblePlan(input: TurnInput, ctx: RunContext, route: RouteDecision, memories: Memory[], personal: boolean, now: Date): TurnPlan {
  const s = ctx.settings()
  const system = buildSystemMessages({
    now,
    settings: promptSettings(personal ? s : { ...s, ownerName: undefined }),
    profile: personal ? getProfile(ctx) : undefined,
    style: personal ? getStyle(ctx) : undefined,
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

function interviewPlan(input: TurnInput, ctx: RunContext, available: string[]): TurnPlan {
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
