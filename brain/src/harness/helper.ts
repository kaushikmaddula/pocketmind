/**
 * Calls to the cheap helper model (router, memory, curator, style, titles, compaction) and the critic.
 * Usage is attributed through `feature`; the core ModelClient records it against the budget.
 */
import { BrainError, type ChatMessage, type Db, type JsonSchema, type Kv, type ModelClient, type ModelRequest } from '../contracts'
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

/** Thrown (and quietly handled by every caller) when the configured helper/critic model isn't in the catalog. */
export class HelperUnavailable extends Error {
  constructor(readonly model: string) {
    super(`model ${model} is not in the OpenRouter catalog`)
    this.name = 'HelperUnavailable'
  }
}

/**
 * A helper call to a model the catalog doesn't list would fail anyway (typo in settings, retired model); skipping it
 * lets every harness feature fall back (keyword routing, no extraction) instead of burning a request. If the catalog
 * itself can't be read, the call is attempted.
 */
async function ensureKnown(ctx: HarnessCtx, model: string): Promise<void> {
  let known = true
  try {
    known = !!(await ctx.models.getModel(model))
  } catch {
    known = true
  }
  if (!known) throw new HelperUnavailable(model)
}

/** Plain-text helper call; returns the reply with think tags stripped. Throws on provider errors. */
export async function helperText(ctx: HarnessCtx, call: HelperCall): Promise<string> {
  const req = request(ctx, call)
  await ensureKnown(ctx, req.model)
  const res = await ctx.models.complete(req)
  return stripThinking(res.text)
}

/**
 * Structured helper call. Uses the ModelClient's JSON mode with a schema (core's client already falls back to
 * instruction-only JSON and repairs once). Other clients that throw get one plain attempt here.
 */
export async function helperJson<T extends Record<string, unknown>>(
  ctx: HarnessCtx,
  call: HelperCall & { schemaName: string; schema: JsonSchema },
): Promise<T> {
  const req = request(ctx, call)
  await ensureKnown(ctx, req.model)
  try {
    const value = await ctx.models.json<T>({ ...req, responseSchema: { name: call.schemaName, schema: call.schema } })
    if (value && typeof value === 'object') return value
  } catch (err) {
    // budget, cancellation and provider errors from core are final (core already retried and repaired)
    if (isAbort(err) || err instanceof BrainError) throw err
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
  if (err instanceof HelperUnavailable) return // expected when a model id isn't in the catalog; the feature falls back
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  console.warn(`[harness] ${task} failed: ${msg.replace(/\b(?:sk|pk|rk)-[\w-]{6,}/gi, '[redacted]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')}`)
}

/** Model family = the provider prefix of an OpenRouter id ("anthropic/claude-…" → "anthropic"). */
export function modelFamily(model: string): string {
  return model.split('/')[0]?.toLowerCase() ?? model
}
