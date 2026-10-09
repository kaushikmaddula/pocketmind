import { pickHelperModel } from '@/lib/catalog'
import { getSettings, updateSettings } from '@/lib/settings'
import type { ModelInfo, Settings } from '@/lib/types'

/** Ordered by preference: balanced flagships first, the priciest last. */
const FLAGSHIPS: ((id: string) => boolean)[] = [
  (id) => /claude[\w.-]*sonnet|sonnet[\w.-]*claude/.test(id),
  (id) => /gpt-5/.test(id) && !/mini|nano|pro|codex|search|audio|realtime|image|chat/.test(id),
  (id) => /gemini[\w.-]*-pro/.test(id) && !/image|tts|vision/.test(id),
  (id) => /grok-4/.test(id) && !/mini|image|vision|code/.test(id),
  (id) => /claude[\w.-]*opus/.test(id),
]

function isTextChat(m: ModelInfo): boolean {
  return m.kind === 'chat' && m.outputModalities.includes('text')
}

/** Variant suffixes (":free", ":thinking"), previews and dated snapshots rank below the plain alias. */
function penalty(id: string): number {
  let p = 0
  if (id.includes(':')) p += 4
  if (/preview|exp|beta/.test(id)) p += 2
  if (/\d{4}-?\d{2}-?\d{2}|-\d{4}(?:$|-)/.test(id)) p += 1
  return p
}

/** A strong flagship from the catalog if present, otherwise the first chat model. */
export function pickDefaultModel(models: ModelInfo[]): ModelInfo | undefined {
  let best: { model: ModelInfo; rank: number[] } | undefined
  for (const model of models) {
    if (!isTextChat(model)) continue
    const id = model.id.toLowerCase()
    const family = FLAGSHIPS.findIndex((test) => test(id))
    if (family < 0) continue
    const rank = [family, penalty(id), -(model.createdAt ?? 0), id.length]
    if (!best || compareRanks(rank, best.rank) < 0) best = { model, rank }
  }
  return best?.model ?? models.find(isTextChat) ?? models.find((m) => m.kind === 'chat')
}

function compareRanks(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!
    if (d !== 0) return d
  }
  return 0
}

function safeHelper(models: ModelInfo[]): ModelInfo | undefined {
  try {
    return pickHelperModel(models)
  } catch {
    return models.find(isTextChat)
  }
}

/** Default + helper picks for a fresh catalog. */
export function chooseModelDefaults(models: ModelInfo[]): Pick<Settings, 'defaultModelKey' | 'helperModelKey'> {
  return { defaultModelKey: pickDefaultModel(models)?.key, helperModelKey: safeHelper(models)?.key }
}

/** After the catalog changes, replaces a default/helper model that no longer exists. */
export async function ensureModelDefaults(models: ModelInfo[]): Promise<void> {
  if (!models.length) return
  const { defaultModelKey, helperModelKey } = await getSettings()
  const keys = new Set(models.map((m) => m.key))
  const patch: Partial<Settings> = {}
  if (!defaultModelKey || !keys.has(defaultModelKey)) patch.defaultModelKey = pickDefaultModel(models)?.key
  if (!helperModelKey || !keys.has(helperModelKey)) patch.helperModelKey = safeHelper(models)?.key
  if (Object.keys(patch).length) await updateSettings(patch)
}
