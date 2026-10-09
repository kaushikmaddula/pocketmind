import type { CompatMessage, CompatPart } from './chatCompletions'
import { fnv1a } from './hash'

/**
 * OpenRouter models that only cache at explicit `cache_control` breakpoints: Anthropic Claude and Alibaba's
 * explicit-cache Qwen models. OpenAI, Grok, DeepSeek, Gemini 2.5+ etc. cache prefixes automatically.
 */
const EXPLICIT_CACHE = /^anthropic\/|^qwen\/qwen(3(\.\d+)?)?-(max|plus|coder-plus|coder-flash)(:|$)/

/** Smallest documented cacheable prefix (Claude 5.x: 512 tokens); shorter prefixes are never cached. */
export const MIN_CACHE_TOKENS = 512
const ATTACHMENT_TOKENS = 1000
const EPHEMERAL = { type: 'ephemeral' } as const

export function needsCacheBreakpoints(modelId: string): boolean {
  return EXPLICIT_CACHE.test(modelId)
}

function estimateTokens(content: string | CompatPart[]): number {
  if (typeof content === 'string') return Math.ceil(content.length / 4)
  let n = 0
  for (const p of content) n += p.type === 'text' ? Math.ceil(p.text.length / 4) : ATTACHMENT_TOKENS
  return n
}

/** Marks the message's last text part (attachments can't carry cache_control); undefined when there is none. */
function markLastText(content: string | CompatPart[]): CompatPart[] | undefined {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content, cache_control: EPHEMERAL }] : undefined
  for (let i = content.length - 1; i >= 0; i--) {
    const part = content[i]
    if (part?.type !== 'text' || !part.text) continue
    const out = [...content]
    out[i] = { ...part, cache_control: EPHEMERAL }
    return out
  }
  return undefined
}

/**
 * Adds at most the 4 allowed breakpoints: the first and the last of the leading system messages (stable
 * instructions stay cached when a later system block such as memories changes), the newest user message (so
 * the next turn re-reads the whole history) and the user message before it (keeps a hit within reach of the
 * lookback window even when the newest turn is long). Breakpoints whose prefix is shorter than any model's
 * minimum are skipped.
 */
export function addCacheBreakpoints(messages: CompatMessage[]): CompatMessage[] {
  const targets = new Set<number>()
  let lastSystem = -1
  while (messages[lastSystem + 1]?.role === 'system') lastSystem++
  if (lastSystem >= 0) targets.add(0).add(lastSystem)
  const users = messages.flatMap((m, i) => (m.role === 'user' ? [i] : []))
  for (const i of users.slice(-2)) targets.add(i)
  let prefix = 0
  return messages.map((m, i) => {
    prefix += estimateTokens(m.content)
    if (!targets.has(i) || prefix < MIN_CACHE_TOKENS) return m
    const content = markLastText(m.content)
    return content ? { ...m, content } : m
  })
}

/** Stable conversation key within OpenAI's 64-character `prompt_cache_key` limit. */
export function promptCacheKey(key: string): string {
  return key.length <= 64 ? key : `pm_${fnv1a(key)}`
}
