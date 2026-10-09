import type { ModelInfo, ProviderId } from '@/lib/types'
import { completeDraft, type DraftModel } from './drafts'
import { finalizeOpenAIDraft, listOpenAIDrafts } from './openai'
import { listOpenRouterModels } from './openrouter'
import { finalizeXaiDraft, listXaiDrafts } from './xai'

export type { DraftModel } from './drafts'

/** Provider listing before enrichment. OpenRouter entries are already complete. Throws ProviderError. */
export async function listDraftModels(provider: ProviderId, apiKey: string): Promise<DraftModel[]> {
  switch (provider) {
    case 'openrouter':
      return listOpenRouterModels(apiKey)
    case 'openai':
      return listOpenAIDrafts(apiKey)
    case 'xai':
      return listXaiDrafts(apiKey)
  }
}

/** Fills whatever is still unknown with per-provider heuristics. */
export function finalizeModel(draft: DraftModel): ModelInfo {
  switch (draft.provider) {
    case 'openai':
      return finalizeOpenAIDraft(draft)
    case 'xai':
      return finalizeXaiDraft(draft)
    case 'openrouter':
      return completeDraft(draft, {
        name: draft.id,
        inputModalities: ['text'],
        outputModalities: draft.kind === 'image' ? ['image'] : ['text'],
        supportsReasoning: false,
        supportsTools: false,
      })
  }
}
