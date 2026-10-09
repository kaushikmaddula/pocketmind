import { getModel, pickHelperModel } from '@/lib/catalog'
import { db } from '@/lib/db'
import { thinksOnlyWhenAsked } from '@/lib/engine/effort'
import { completeText, ProviderError, type ChatRequest } from '@/lib/providers'
import { getSettings } from '@/lib/settings'
import type { ModelInfo, Settings } from '@/lib/types'

/** Small background model (titles, memory) plus the key to call it with. */
export interface Helper {
  model: ModelInfo
  apiKey: string
}

export const HELPER_MAX_OUTPUT_TOKENS = 300
/** Reasoning tokens count against the output cap, so reasoning models get extra room. */
const REASONING_HEADROOM_TOKENS = 1200
const HELPER_TIMEOUT_MS = 30_000

function withKey(model: ModelInfo | undefined, settings: Settings): Helper | null {
  if (!model || model.kind !== 'chat') return null
  const apiKey = settings.keys[model.provider]
  return apiKey ? { model, apiKey } : null
}

/**
 * settings.helperModelKey → catalog lookup, else pickHelperModel over cached models with a configured key.
 * Returns null (never throws) when no usable helper exists; callers then silently skip.
 */
export async function resolveHelper(settings?: Settings): Promise<Helper | null> {
  try {
    const s = settings ?? (await getSettings())
    if (s.helperModelKey) {
      const chosen = withKey(await getModel(s.helperModelKey), s)
      if (chosen) return chosen
    }
    const candidates = (await db.models.toArray()).filter((m) => !!s.keys[m.provider])
    if (!candidates.length) return null
    return withKey(pickHelperModel(candidates), s)
  } catch (err) {
    warnBackground('helper lookup', err)
    return null
  }
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined
}

/** One small non-streaming helper call. Throws ProviderError. */
export function runHelper(helper: Helper, system: string, user: string, maxOutputTokens = HELPER_MAX_OUTPUT_TOKENS): Promise<string> {
  const { model, apiKey } = helper
  const req: ChatRequest = {
    model,
    apiKey,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    maxOutputTokens: model.supportsReasoning ? maxOutputTokens + REASONING_HEADROOM_TOKENS : maxOutputTokens,
    signal: timeoutSignal(HELPER_TIMEOUT_MS),
  }
  // opt-in thinkers (e.g. Claude 4.x) answer these tiny tasks fastest with no reasoning request at all
  if (model.supportsReasoning && !thinksOnlyWhenAsked(model)) req.reasoningEffort = 'low'
  return completeText(req)
}

export function redactSecrets(text: string): string {
  return text
    .replace(/\b(?:sk|pk|rk|xai)-[\w-]{6,}/gi, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
}

/** Short, key-free description of an error for logs. */
export function describeError(err: unknown): string {
  if (err instanceof ProviderError) return `${err.provider}/${err.code}${err.status ? ` (${err.status})` : ''}`
  if (err instanceof Error) return redactSecrets(`${err.name}: ${err.message}`)
  return 'unknown error'
}

export function warnBackground(task: string, err: unknown): void {
  console.warn(`[pocketmind] ${task} failed: ${describeError(err)}`)
}
