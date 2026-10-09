import type { CacheUsage } from '@/lib/cost'
import type { Modality, ReasoningEffort } from '@/lib/types'
import type { ChatRequest, ChatRequestMessage } from './types'

export type Json = Record<string, unknown>

export function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined
}

export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const MODALITIES: Modality[] = ['text', 'image', 'file', 'audio', 'video']

export function toModalities(list: unknown): Modality[] {
  if (!Array.isArray(list)) return []
  const out: Modality[] = []
  for (const m of list) {
    if (MODALITIES.includes(m as Modality) && !out.includes(m as Modality)) out.push(m as Modality)
  }
  return out
}

/**
 * The effort to send, or undefined when the model can't take one, the user left it on default,
 * or the model only accepts other levels (the provider's default is used then).
 */
export function reasoningEffortFor(req: ChatRequest): Exclude<ReasoningEffort, 'default'> | undefined {
  const effort = req.reasoningEffort
  if (!req.model.supportsReasoning || !effort || effort === 'default') return undefined
  if (req.model.reasoningEfforts && !req.model.reasoningEfforts.includes(effort)) return undefined
  return effort
}

export function lastUserText(messages: ChatRequestMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m?.role === 'user') return m.content.trim()
  }
  return ''
}

/** `cached_tokens` / `cache_write_tokens` from `prompt_tokens_details` (chat) or `input_tokens_details` (Responses). */
export function addCacheCounts(usage: CacheUsage, details: unknown): void {
  if (!isObj(details)) return
  const cached = num(details.cached_tokens)
  const written = num(details.cache_write_tokens)
  if (cached) usage.cachedInputTokens = cached
  if (written) usage.cacheWriteTokens = written
}

/** Avoids float noise like 0.15000000000000002 after unit conversions. */
export function roundNum(n: number): number {
  return Number(n.toPrecision(12))
}
