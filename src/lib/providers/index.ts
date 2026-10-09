// CONTRACT — owned by the Providers agent. Keep these exported signatures exactly.
import type { ModelInfo, ProviderId } from '../types'
import { trackChat } from './activity'
import { ProviderError, isRetryable, toProviderError } from './errors'
import { finalizeModel, listDraftModels } from './listing'
import { generateOpenAIImage, streamOpenAI, validateOpenAIKey } from './openai'
import { generateOpenRouterImage, openRouterCredits, streamOpenRouter, validateOpenRouterKey } from './openrouter'
import type { ChatRequest, ChatResult, KeyValidation, StreamCallbacks } from './types'
import { lastUserText } from './util'
import { warmConnection } from './warm'
import { generateXaiImage, streamXai, validateXaiKey } from './xai'

export { ProviderError } from './errors'
export type { ProviderErrorCode, ProviderErrorExtra } from './errors'
export type { CacheUsage } from '../cost'
export type { ChatRequest, ChatRequestMessage, ChatResult, KeyValidation, StreamCallbacks } from './types'

/** Cheap authenticated call proving the key works. Never throws. */
export async function validateKey(provider: ProviderId, apiKey: string): Promise<KeyValidation> {
  const key = apiKey.trim()
  if (!key) return { ok: false, code: 'invalid_key', error: 'Enter an API key' }
  try {
    switch (provider) {
      case 'openrouter':
        return await validateOpenRouterKey(key)
      case 'openai':
        return await validateOpenAIKey(key)
      case 'xai':
        return await validateXaiKey(key)
    }
  } catch (err) {
    const e = toProviderError(provider, err)
    return { ok: false, error: e.message, code: e.code }
  }
}

/** Lists models available to this key, normalized to ModelInfo (not yet enriched). Throws ProviderError. */
export async function listModels(provider: ProviderId, apiKey: string): Promise<ModelInfo[]> {
  try {
    return (await listDraftModels(provider, apiKey.trim())).map(finalizeModel)
  } catch (err) {
    throw toProviderError(provider, err)
  }
}

async function generateImage(req: ChatRequest, cb: StreamCallbacks): Promise<ChatResult> {
  const { provider } = req.model
  const prompt = lastUserText(req.messages)
  if (!prompt) throw new ProviderError(provider, 'bad_request', 'Describe the image you want in your message.')
  switch (provider) {
    case 'openrouter':
      return generateOpenRouterImage(req, prompt, cb)
    case 'openai':
      return generateOpenAIImage(req, prompt, cb)
    case 'xai':
      return generateXaiImage(req, prompt, cb)
  }
}

/**
 * Streams a reply. Routes to the right provider + endpoint based on req.model
 * (including kind === 'image' models, which emit onImage). Resolves with usage when done.
 * Throws ProviderError (code 'aborted' when req.signal aborts).
 */
export async function streamChat(req: ChatRequest, cb: StreamCallbacks): Promise<ChatResult> {
  const { provider } = req.model
  try {
    if (req.signal?.aborted) throw new ProviderError(provider, 'aborted', 'Stopped')
    return await trackChat(() => {
      if (req.model.kind === 'image') return generateImage(req, cb)
      switch (provider) {
        case 'openrouter':
          return streamOpenRouter(req, cb)
        case 'openai':
          return streamOpenAI(req, cb)
        case 'xai':
          return streamXai(req, cb)
      }
    })
  } catch (err) {
    throw toProviderError(provider, err, req.signal)
  }
}

/** Non-streaming convenience for background tasks (titles, memory). Returns the full text. Throws ProviderError. */
export async function completeText(req: ChatRequest): Promise<string> {
  if (req.model.kind === 'image') {
    throw new ProviderError(req.model.provider, 'bad_request', 'This task needs a text model, not an image model.')
  }
  let text = ''
  await streamChat(req, {
    onText(delta) {
      text += delta
    },
  })
  return text.trim()
}

/**
 * Opens / refreshes a warm connection to the provider's API origin so the next request skips DNS + TCP + TLS.
 * Cheap, fire-and-forget, throttled internally (≤ once per 45 s per origin, real requests count). Never throws,
 * never sends a key.
 */
export function warmUp(provider: ProviderId): void {
  warmConnection(provider)
}

/**
 * True when retrying the same request may succeed (rate limit, 408/425/5xx/529 / overloaded, network drop,
 * idle stall) — never for auth, credits, bad request, context length, content filter, 404 model or abort.
 * `ProviderError.retryAfterMs` carries the provider's requested delay when it gave one.
 */
export function isRetryableError(error: unknown): boolean {
  return isRetryable(error)
}

/** Remaining OpenRouter credit in USD, or undefined if unknown. Never throws. */
export async function getOpenRouterCredits(apiKey: string): Promise<number | undefined> {
  try {
    return await openRouterCredits(apiKey.trim())
  } catch {
    return undefined
  }
}
