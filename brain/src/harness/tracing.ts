import { uuid7 } from 'langsmith'
import type { RunContext } from '../contracts'

/**
 * The LangSmith REST endpoint accepts completed runs. Send a fixed schema instead of instrumenting the agent:
 * the default SDK exporter can merge host environment metadata, prompts, outputs and exceptions.
 */
export function tracePlan(ctx: RunContext, startedAt: number, dispatch: string, recall: string): void {
  if (ctx.incognito || ctx.memoryDisabled || !ctx.waitUntil || ctx.env.POCKETMIND_TRACE_METADATA !== 'true') return
  const key = ctx.env.POCKETMIND_LANGSMITH_KEY?.trim()
  if (!key || !['chat', 'research', 'council'].includes(dispatch) ||
    !['matched', 'empty', 'skipped', 'unavailable'].includes(recall)) return
  const send = async () => {
    const response = await fetch('https://api.smith.langchain.com/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      redirect: 'manual',
      signal: AbortSignal.timeout(2000),
      body: JSON.stringify({
        id: uuid7(), name: 'PocketMind planner', run_type: 'chain', session_name: 'pocketmind',
        inputs: {}, outputs: {},
        start_time: new Date(startedAt).toISOString(),
        end_time: new Date().toISOString(),
        extra: { metadata: { dispatch, recall } },
      }),
    })
    await response.body?.cancel()
    if (!response.ok) throw new Error('Trace rejected')
  }
  // Tracing must never delay or fail an answer, or log a response body / API key.
  try {
    ctx.waitUntil(send().catch(() => { console.warn('[planner] metadata trace unavailable') }))
  } catch {
    // A disposed request cannot start background work.
  }
}
