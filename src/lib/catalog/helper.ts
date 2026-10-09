import type { ModelInfo } from '@/lib/types'

const SMALL = /(^|[-_\s./:])(mini|nano|flash|lite|haiku|fast)($|[-_\s.:])/i
const UNSUITED = /guard|safety|moderation|embed|search|online|deep-research|multi-agent|audio|tts|realtime|transcribe|ocr|codex|vision|image|router|auto$/i
const MIN_CONTEXT = 16_000

function priceOf(m: ModelInfo): number | undefined {
  const p = m.pricing
  if (!p || p.inputPerMTok === undefined || p.outputPerMTok === undefined) return undefined
  return p.inputPerMTok + p.outputPerMTok
}

/** 0 = paid with known price, 1 = free (heavily rate-limited), 2 = unknown price */
function tier(m: ModelInfo): number {
  if (m.free) return 1
  const price = priceOf(m)
  if (price === undefined) return 2
  return price > 0 ? 0 : 1
}

/** Best cheap, fast, text-capable chat model for background tasks (titles, memory). */
export function pickHelperModel(models: ModelInfo[]): ModelInfo | undefined {
  const candidates = models.filter(
    (m) =>
      m.kind === 'chat' &&
      m.inputModalities.includes('text') &&
      m.outputModalities.includes('text') &&
      !m.outputModalities.includes('image') &&
      (m.contextLength === undefined || m.contextLength >= MIN_CONTEXT) &&
      !UNSUITED.test(m.id),
  )
  const label = (m: ModelInfo) => `${m.id} ${m.name}`
  candidates.sort(
    (a, b) =>
      tier(a) - tier(b) ||
      Number(!SMALL.test(label(a))) - Number(!SMALL.test(label(b))) ||
      Number(a.supportsReasoning) - Number(b.supportsReasoning) ||
      (priceOf(a) ?? Infinity) - (priceOf(b) ?? Infinity) ||
      Number(a.contextLength === undefined) - Number(b.contextLength === undefined) ||
      (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
      a.key.localeCompare(b.key),
  )
  return candidates[0]
}
