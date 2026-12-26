/**
 * Compile per turn so callbacks, memories and model output stay in this request's closure. No checkpoint or
 * process-global thread cache: the authenticated Durable Object owns history, resume and long-term memory.
 */
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { getEnvironmentVariable } from '@langchain/core/utils/env'
import { isTracingEnabled } from 'langsmith'
import type { Memory } from '../../../shared/protocol'
import type { RunContext, TurnPlan } from '../contracts'
import { tracePlan } from './tracing'
import type { RouteDecision } from './router'

type Dispatch = 'chat' | 'research' | 'council'
type Recall = 'skipped' | 'empty' | 'matched' | 'unavailable'

// Only coarse control signals ever enter graph state, even with tracing switched off.
const State = Annotation.Root({
  recallAllowed: Annotation<boolean>(),
  dispatch: Annotation<Dispatch>(),
  recall: Annotation<Recall>(),
  ready: Annotation<boolean>(),
})

interface Jobs {
  recallAllowed: boolean
  route(): Promise<RouteDecision>
  recall(): Promise<Memory[]>
  assemble(route: RouteDecision, memories: Memory[]): TurnPlan
}

export async function planWithGraph(ctx: RunContext, jobs: Jobs): Promise<TurnPlan> {
  // LangChain can create a tracer independently of LangSmith's per-call opt-out. Never run instrumented
  // nodes when a library-wide tracing flag is active, even if the owner's metadata option is enabled.
  const ambientFlags = ['LANGSMITH_TRACING', 'LANGSMITH_TRACING_V2', 'LANGCHAIN_TRACING', 'LANGCHAIN_TRACING_V2']
  if (isTracingEnabled() || ambientFlags.some((flag) => getEnvironmentVariable(flag) === 'true')) {
    const [route, memories] = await Promise.all([jobs.route(), jobs.recallAllowed ? jobs.recall().catch(() => []) : []])
    return jobs.assemble(route, memories)
  }
  const startedAt = Date.now()
  let decision: RouteDecision | undefined
  let memories: Memory[] = []
  let plan: TurnPlan | undefined

  const graph = new StateGraph(State)
    .addNode('route', async () => {
      decision = await jobs.route()
      return { dispatch: decision.delegate ?? 'chat' as const }
    })
    .addNode('memory', async ({ recallAllowed }) => {
      if (!recallAllowed) return { recall: 'skipped' as const }
      try {
        memories = await jobs.recall()
        return { recall: memories.length ? 'matched' as const : 'empty' as const }
      } catch {
        // Never retry paid calls or send database / model exception text to a trace.
        return { recall: 'unavailable' as const }
      }
    })
    .addNode('assemble', () => {
      if (!decision) throw new Error('Missing turn route')
      plan = jobs.assemble(decision, memories)
      return { ready: true }
    })
    .addEdge(START, 'route')
    .addEdge(START, 'memory')
    .addEdge(['route', 'memory'], 'assemble')
    .addEdge('assemble', END)
    .compile({ name: 'PocketMind planner' })

  const state = await graph.invoke({ recallAllowed: jobs.recallAllowed }, { signal: ctx.signal })
  if (!state.ready || !plan) throw new Error('Incomplete turn plan')
  tracePlan(ctx, startedAt, state.dispatch, state.recall)
  return plan
}
