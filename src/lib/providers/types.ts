import type { Attachment, Citation, ModelInfo, ReasoningEffort, RoutingPreference, Usage } from '@/lib/types'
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
  /** OpenRouter provider routing preference (ignored by other providers) */
  routing?: RoutingPreference
  /** add provider prompt-caching hints (e.g. Anthropic cache_control via OpenRouter) so long chats re-read their prefix cheaply */
  promptCache?: boolean
  /** stable per-conversation key for providers with automatic prefix caching (e.g. OpenAI prompt_cache_key) */
  cacheKey?: string
  /**
   * abort with a retryable ProviderError('network', stalled: true) if the stream sends no bytes for this long,
   * counted from sending the request (keepalive comments count). Streaming chat only, not image generation.
   */
  idleTimeoutMs?: number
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
