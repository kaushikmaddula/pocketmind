// CONTRACT STUB — owned by the Providers agent. Keep these exported signatures exactly.
import type { Attachment, ModelInfo, ProviderId, ReasoningEffort, Usage } from '../types'

export type ProviderErrorCode =
  | 'invalid_key'
  | 'insufficient_credits'
  | 'rate_limited'
  | 'model_unavailable'
  | 'context_too_long'
  | 'content_filtered'
  | 'bad_request'
  | 'network'
  | 'aborted'
  | 'unknown'

export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly provider: ProviderId
  readonly status?: number
  constructor(provider: ProviderId, code: ProviderErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'ProviderError'
    this.provider = provider
    this.code = code
    this.status = status
  }
}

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
  signal?: AbortSignal
}

export interface StreamCallbacks {
  onText(delta: string): void
  onReasoning?(delta: string): void
  onImage?(image: { mimeType: string; blob: Blob }): void
}

export interface ChatResult {
  usage?: Usage
  finishReason?: string
}

export type KeyValidation =
  | { ok: true; creditsUsd?: number }
  | { ok: false; error: string; code: ProviderErrorCode }

/** Cheap authenticated call proving the key works. Never throws. */
export async function validateKey(_provider: ProviderId, _apiKey: string): Promise<KeyValidation> {
  throw new Error('not implemented')
}

/** Lists models available to this key, normalized to ModelInfo (not yet enriched). Throws ProviderError. */
export async function listModels(_provider: ProviderId, _apiKey: string): Promise<ModelInfo[]> {
  throw new Error('not implemented')
}

/**
 * Streams a reply. Routes to the right provider + endpoint based on req.model
 * (including kind === 'image' models, which emit onImage). Resolves with usage when done.
 * Throws ProviderError (code 'aborted' when req.signal aborts).
 */
export async function streamChat(_req: ChatRequest, _cb: StreamCallbacks): Promise<ChatResult> {
  throw new Error('not implemented')
}

/** Non-streaming convenience for background tasks (titles, memory). Returns the full text. Throws ProviderError. */
export async function completeText(_req: ChatRequest): Promise<string> {
  throw new Error('not implemented')
}

/** Remaining OpenRouter credit in USD, or undefined if unknown. Never throws. */
export async function getOpenRouterCredits(_apiKey: string): Promise<number | undefined> {
  throw new Error('not implemented')
}
