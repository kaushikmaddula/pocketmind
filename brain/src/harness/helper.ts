/**
 * Calls to the cheap helper model (router, memory, curator, style, titles, compaction) and the critic.
 * Usage is attributed through `feature`; the core ModelClient records it against the budget.
 */
import type { ChatMessage, Db, JsonSchema, Kv, ModelClient, ModelRequest } from '../contracts'
import type { BrainSettings } from '../../../shared/protocol'
import { extractJsonObject, stripThinking } from './text'

/** What harness code needs from either a RunContext or a RouteContext. */
export interface HarnessCtx {
  db: Db
  kv(namespace: string): Kv
  models: ModelClient
  settings(): BrainSettings
  now(): Date
  signal?: AbortSignal
}

export interface HelperCall {
  feature: string
  system: string
  user: string
  /** defaults to settings.helperModel */
  model?: string
  maxTokens?: number
  temperature?: number
  /** defaults to minimal thinking; the critic asks for a little more */
  reasoning?: ModelRequest['reasoning']
  signal?: AbortSignal
}

/** Thinking for helper jobs is kept minimal: they are small classification / rewriting tasks. */
const HELPER_REASONING: ModelRequest['reasoning'] = { effort: 'minimal', exclude: true }

function request(ctx: HarnessCtx, call: HelperCall): ModelRequest {
  const messages: ChatMessage[] = [
    { role: 'system', content: call.system },
    { role: 'user', content: call.user },
  ]
  return {
    model: call.model ?? ctx.settings().helperModel,
    messages,
    maxTokens: call.maxTokens ?? 600,
    temperature: call.temperature ?? 0,
    reasoning: call.reasoning ?? HELPER_REASONING,
    feature: call.feature,
    signal: call.signal ?? ctx.signal,
  }
}

/** Plain-text helper call; returns the reply with think tags stripped. Throws on provider errors. */
export async function helperText(ctx: HarnessCtx, call: HelperCall): Promise<string> {
  const res = await ctx.models.complete(request(ctx, call))
  return stripThinking(res.text)
}

/**
 * Structured helper call. Uses the ModelClient's JSON mode with a schema; if the model or provider rejects that,
 * falls back to a plain completion and pulls the JSON object out of the text. Throws when neither yields JSON.
 */
export async function helperJson<T extends Record<string, unknown>>(
  ctx: HarnessCtx,
  call: HelperCall & { schemaName: string; schema: JsonSchema },
): Promise<T> {
  const req = request(ctx, call)
  try {
    const value = await ctx.models.json<T>({ ...req, responseSchema: { name: call.schemaName, schema: call.schema } })
    if (value && typeof value === 'object') return value
  } catch (err) {
    if (isAbort(err)) throw err
    // fall through to the plain-text attempt
  }
  const res = await ctx.models.complete({
    ...req,
    messages: [
      { role: 'system', content: `${call.system}\n\nReply with one JSON object only. No prose, no code fences.` },
      { role: 'user', content: call.user },
    ],
  })
  const obj = extractJsonObject(res.text)
  if (!obj) throw new Error(`${call.feature}: helper returned no JSON`)
  return obj as T
}

export function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || /aborted|cancelled/i.test(err.message))
}

/** Logs a background failure without leaking keys. */
export function warn(task: string, err: unknown): void {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  console.warn(`[harness] ${task} failed: ${msg.replace(/\b(?:sk|pk|rk)-[\w-]{6,}/gi, '[redacted]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')}`)
}

/** Model family = the provider prefix of an OpenRouter id ("anthropic/claude-…" → "anthropic"). */
export function modelFamily(model: string): string {
  return model.split('/')[0]?.toLowerCase() ?? model
}
