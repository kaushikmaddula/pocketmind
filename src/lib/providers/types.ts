import type { Attachment, Citation, ModelInfo, ReasoningEffort, Usage } from '@/lib/types'
import type { ProviderErrorCode } from './errors'

export interface ChatRequestMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
  /** only on user messages */
  attachments?: Attachment[]
}

export interface ChatRequest {
  model: ModelInfo
  apiKey: string
  messages: ChatRequestMessage[]
  reasoningEffort?: ReasoningEffort
  temperature?: number
  maxOutputTokens?: number
  /** use provider-native web search (only when model.supportsWebSearch) */
  webSearch?: boolean
  signal?: AbortSignal
}

export interface StreamCallbacks {
  onText(delta: string): void
  onReasoning?(delta: string): void
  onImage?(image: { mimeType: string; blob: Blob }): void
  /** full, de-duplicated list of sources so far (replace, don't append) */
  onCitations?(citations: Citation[]): void
}

export interface ChatResult {
  usage?: Usage
  finishReason?: string
}

export type KeyValidation =
  | { ok: true; creditsUsd?: number }
  | { ok: false; error: string; code: ProviderErrorCode }
