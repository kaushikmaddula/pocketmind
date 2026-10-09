import type { ModelInfo, Modality } from '@/lib/types'

/**
 * A model as listed by its provider before enrichment: identity is known, anything the provider's
 * list endpoint doesn't tell us is left undefined so enrichment / heuristics can fill it.
 */
export type DraftModel = Pick<ModelInfo, 'key' | 'provider' | 'id' | 'kind'> &
  Partial<Omit<ModelInfo, 'key' | 'provider' | 'id' | 'kind'>> & {
    /** alternative ids the provider accepts for this model (xAI) */
    aliases?: string[]
  }

export interface DraftDefaults {
  name: string
  inputModalities: Modality[]
  outputModalities: Modality[]
  supportsReasoning: boolean
  supportsTools: boolean
  supportsWebSearch?: boolean
  reasoningEfforts?: ModelInfo['reasoningEfforts']
}

export function completeDraft(d: DraftModel, defaults: DraftDefaults): ModelInfo {
  const m: ModelInfo = {
    key: d.key,
    provider: d.provider,
    id: d.id,
    name: d.name ?? defaults.name,
    inputModalities: d.inputModalities ?? defaults.inputModalities,
    outputModalities: d.outputModalities ?? defaults.outputModalities,
    supportsReasoning: d.supportsReasoning ?? defaults.supportsReasoning,
    supportsTools: d.supportsTools ?? defaults.supportsTools,
    supportsWebSearch: d.supportsWebSearch ?? defaults.supportsWebSearch ?? false,
    kind: d.kind,
  }
  const efforts = d.reasoningEfforts ?? defaults.reasoningEfforts
  if (efforts && m.supportsReasoning) m.reasoningEfforts = efforts
  if (d.description) m.description = d.description
  if (d.contextLength) m.contextLength = d.contextLength
  if (d.pricing && Object.keys(d.pricing).length) m.pricing = d.pricing
  if (d.free !== undefined) m.free = d.free
  if (d.createdAt) m.createdAt = d.createdAt
  return m
}

/** "gpt-4.1-mini" → "GPT-4.1 Mini", "grok-4-1-fast-non-reasoning" → "Grok 4.1 Fast Non-Reasoning" */
export function prettifyModelId(id: string): string {
  const tokens = id.split('-').filter(Boolean)
  const words: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    const next = tokens[i + 1]
    if ((t === 'gpt' || t === 'chatgpt') && next && /^\d/.test(next)) {
      words.push(`${t === 'gpt' ? 'GPT' : 'ChatGPT'}-${next}`)
      i++
    } else if (t === 'gpt') {
      words.push('GPT')
    } else if (t === 'chatgpt') {
      words.push('ChatGPT')
    } else if (/^\d{1,2}$/.test(t) && next && /^\d{1,2}$/.test(next)) {
      words.push(`${t}.${next}`)
      i++
    } else if (t === 'non' && next) {
      words.push(`Non-${next.charAt(0).toUpperCase()}${next.slice(1)}`)
      i++
    } else if (/^o\d/.test(t) && i === 0) {
      words.push(t)
    } else {
      words.push(t.charAt(0).toUpperCase() + t.slice(1))
    }
  }
  return words.join(' ')
}
