import type { DraftModel } from '@/lib/providers/listing'
import { stripSnapshot } from '@/lib/providers/openai'
import { normalizeOpenRouterModel, type OpenRouterRawModel } from '@/lib/providers/openrouter'
import type { Modality, ModelInfo } from '@/lib/types'

export type OpenRouterIndex = Map<string, ModelInfo>

const VENDOR: Partial<Record<DraftModel['provider'], string>> = { openai: 'openai', xai: 'x-ai' }

/** Normalized public OpenRouter entries keyed by lowercase id (base variants only). */
export function buildOpenRouterIndex(raw: OpenRouterRawModel[]): OpenRouterIndex {
  const index: OpenRouterIndex = new Map()
  for (const r of raw) {
    if (!r?.id || r.id.includes(':')) continue
    const m = normalizeOpenRouterModel(r)
    if (m) index.set(m.id.toLowerCase(), m)
  }
  return index
}

/** "grok-4-1-fast" → "grok-4.1-fast" (OpenRouter writes versions with dots). */
function dotVersion(id: string): string {
  return id.replace(/(^|-)(\d{1,2})-(\d{1,2})(?=-|$)/g, '$1$2.$3')
}

/**
 * Candidate OpenRouter ids for a provider model. `exact` candidates name the same model
 * (aliases, dated snapshot ↔ alias); inexact ones (xAI -reasoning/-non-reasoning variants)
 * share metadata but not the display name.
 */
export function enrichmentCandidates(d: DraftModel): { id: string; exact: boolean }[] {
  const out: { id: string; exact: boolean }[] = []
  const add = (id: string, exact: boolean) => {
    if (id && !out.some((c) => c.id === id)) out.push({ id, exact })
  }
  const ids = [d.id, ...(d.aliases ?? [])]
  for (const id of ids) add(id, true)
  for (const id of ids) {
    const base = stripSnapshot(id)
    add(base, true)
    add(base.replace(/-latest$/, ''), true)
  }
  if (d.provider === 'xai') {
    for (const c of [...out]) add(dotVersion(c.id), true)
    for (const c of [...out]) add(c.id.replace(/-(non-)?reasoning$/, ''), false)
  }
  return out
}

function cleanInputs(provider: DraftModel['provider'], inputs: Modality[]): Modality[] {
  // xAI's own chat API reads inline images only; OpenRouter's "file" support for Grok is its own PDF parsing.
  const allowed: Modality[] = provider === 'xai' ? ['text', 'image'] : ['text', 'image', 'file']
  const out = inputs.filter((m) => allowed.includes(m))
  return out.includes('text') ? out : ['text', ...out]
}

function stripVendorPrefix(name: string): string {
  return name.replace(/^[^:]{1,40}:\s+/, '')
}

/** Fills fields the provider's own listing left undefined from the matching public OpenRouter entry. */
export function enrichDraft(draft: DraftModel, index: OpenRouterIndex): DraftModel {
  const vendor = VENDOR[draft.provider]
  if (!vendor || index.size === 0) return draft
  let match: ModelInfo | undefined
  let exact = false
  for (const c of enrichmentCandidates(draft)) {
    const m = index.get(`${vendor}/${c.id}`.toLowerCase())
    if (m && m.kind === draft.kind) {
      match = m
      exact = c.exact
      break
    }
  }
  if (!match) return draft
  const next: DraftModel = { ...draft }
  if (next.name === undefined && exact) next.name = stripVendorPrefix(match.name)
  if (next.description === undefined && match.description) next.description = match.description
  if (next.contextLength === undefined && match.contextLength) next.contextLength = match.contextLength
  if (next.inputModalities === undefined && draft.kind === 'chat') {
    next.inputModalities = cleanInputs(draft.provider, match.inputModalities)
  }
  if (next.pricing === undefined && match.pricing && !match.free) next.pricing = match.pricing
  if (next.supportsReasoning === undefined) next.supportsReasoning = match.supportsReasoning
  if (next.supportsTools === undefined) next.supportsTools = match.supportsTools
  if (next.createdAt === undefined && match.createdAt) next.createdAt = match.createdAt
  return next
}
