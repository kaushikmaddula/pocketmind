import { withCost, type CacheUsage } from '@/lib/cost'
import type { ModelInfo, ProviderId } from '@/lib/types'
import { CitationList } from './citations'
import { onlyText, userContentParts, type ContentPart } from './content'
import { dataUrlToBlob } from './encoding'
import { ProviderError, parseErrorBody, providerError } from './errors'
import { IdleWatch, request, streamEvents } from './http'
import type { ChatRequestMessage, ChatResult, StreamCallbacks } from './types'
import { addCacheCounts, isObj, num, parseJson, str, type Json } from './util'

export type CompatPart =
  | { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } }

export interface CompatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | CompatPart[]
}

function toCompatPart(part: ContentPart): CompatPart {
  if (part.type === 'text') return { type: 'text', text: part.text }
  if (part.type === 'image') return { type: 'image_url', image_url: { url: part.dataUrl } }
  return { type: 'file', file: { filename: part.name, file_data: part.dataUrl } }
}

/** OpenAI chat-completions message list. Empty assistant turns (failed/stopped replies) are dropped. */
export async function toCompatMessages(messages: ChatRequestMessage[], model: ModelInfo): Promise<CompatMessage[]> {
  const out: CompatMessage[] = []
  for (const m of messages) {
    if (m.role !== 'user') {
      if (m.role === 'assistant' && !m.content.trim()) continue
      out.push({ role: m.role, content: m.content })
      continue
    }
    const parts = await userContentParts(m, model)
    const text = onlyText(parts)
    out.push({ role: 'user', content: text ?? parts.map(toCompatPart) })
  }
  return out
}

export interface ParsedUsage {
  usage: CacheUsage
  costUsd?: number
}

/** Chat-completions usage. Handles OpenRouter `cost` (USD) and xAI `cost_in_usd_ticks` (1e10 per USD). */
export function parseCompatUsage(raw: unknown): ParsedUsage | undefined {
  if (!isObj(raw)) return undefined
  const prompt = num(raw.prompt_tokens)
  const completion = num(raw.completion_tokens)
  const total = num(raw.total_tokens)
  const details = isObj(raw.completion_tokens_details) ? raw.completion_tokens_details : {}
  const reasoning = num(details.reasoning_tokens)
  let output = completion
  // xAI reports reasoning separately from completion_tokens; normalize to "output includes reasoning".
  if (output !== undefined && reasoning && prompt !== undefined && total !== undefined && total >= prompt + output + reasoning) {
    output += reasoning
  }
  const usage: CacheUsage = {}
  if (prompt !== undefined) usage.inputTokens = prompt
  if (output !== undefined) usage.outputTokens = output
  if (reasoning) usage.reasoningTokens = reasoning
  addCacheCounts(usage, raw.prompt_tokens_details)
  const ticks = num(raw.cost_in_usd_ticks)
  const costUsd = num(raw.cost) ?? (ticks !== undefined ? ticks / 1e10 : undefined)
  return costUsd === undefined ? { usage } : { usage, costUsd }
}

function reasoningFromDetails(details: unknown): string {
  if (!Array.isArray(details)) return ''
  let out = ''
  for (const d of details) {
    if (!isObj(d)) continue
    if (d.type === 'reasoning.text' && typeof d.text === 'string') out += d.text
    else if (d.type === 'reasoning.summary' && typeof d.summary === 'string') out += d.summary
  }
  return out
}

interface StreamState {
  usage?: ParsedUsage
  finishReason?: string
  emitted: boolean
  images: number
  seenImages: Set<string>
  citations: CitationList
}

async function emitImages(list: unknown, state: StreamState, cb: StreamCallbacks): Promise<void> {
  if (!Array.isArray(list)) return
  for (const item of list) {
    const url = isObj(item) ? (isObj(item.image_url) ? str(item.image_url.url) : str(item.url)) : undefined
    if (!url || state.seenImages.has(url)) continue
    state.seenImages.add(url)
    let image = dataUrlToBlob(url)
    if (!image && /^https:\/\//.test(url)) {
      try {
        const res = await fetch(url)
        if (res.ok) {
          const blob = await res.blob()
          image = { mimeType: blob.type || 'image/png', blob }
        }
      } catch {
        // remote image not reachable (CSP/offline); skip it
      }
    }
    if (!image) continue
    state.images++
    state.emitted = true
    cb.onImage?.(image)
  }
}

async function handleChunk(provider: ProviderId, chunk: Json, state: StreamState, cb: StreamCallbacks): Promise<void> {
  if (chunk.error !== undefined && chunk.error !== null) throw providerError(provider, parseErrorBody(chunk))
  const choices = Array.isArray(chunk.choices) ? chunk.choices : []
  const choice = isObj(choices[0]) ? choices[0] : undefined
  const delta = choice && (isObj(choice.delta) ? choice.delta : isObj(choice.message) ? choice.message : undefined)
  if (delta) {
    const reasoning = str(delta.reasoning) ?? str(delta.reasoning_content) ?? reasoningFromDetails(delta.reasoning_details)
    if (reasoning) {
      state.emitted = true
      cb.onReasoning?.(reasoning)
    }
    const text = str(delta.content)
    if (text) {
      state.emitted = true
      cb.onText(text)
    }
    await emitImages(delta.images, state, cb)
  }
  // OpenRouter streams `url_citation` annotations on the delta; some upstreams send a top-level `citations` list.
  const annotated = state.citations.addAnnotations(delta?.annotations)
  const listed = state.citations.addSources(chunk.citations)
  if (annotated || listed) cb.onCitations?.(state.citations.list)
  const finish = choice ? str(choice.finish_reason) : undefined
  if (finish) state.finishReason = finish
  const usage = parseCompatUsage(chunk.usage)
  if (usage) state.usage = usage
}

export interface CompatStreamOptions {
  provider: ProviderId
  url: string
  headers: Record<string, string>
  body: Json
  model: ModelInfo
  signal?: AbortSignal
  /** see ChatRequest.idleTimeoutMs */
  idleTimeoutMs?: number
}

/** Streams an OpenAI-compatible `/chat/completions` request (shared by OpenRouter and xAI). */
export async function streamChatCompletions(opts: CompatStreamOptions, cb: StreamCallbacks): Promise<ChatResult> {
  const { provider, signal } = opts
  const watch = new IdleWatch(provider, signal, opts.idleTimeoutMs)
  const state: StreamState = { emitted: false, images: 0, seenImages: new Set(), citations: new CitationList() }
  try {
    const res = await request(provider, opts.url, { method: 'POST', headers: opts.headers, body: JSON.stringify(opts.body), signal }, watch)
    for await (const event of streamEvents(provider, res, signal, watch)) {
      if (event.data === '[DONE]') break
      const chunk = parseJson(event.data)
      if (isObj(chunk)) await handleChunk(provider, chunk, state, cb)
    }
  } finally {
    watch.stop()
  }
  if (signal?.aborted) throw new ProviderError(provider, 'aborted', 'Stopped')
  if (state.finishReason === 'error' && !state.emitted) {
    throw new ProviderError(provider, 'unknown', 'The model stopped with an error before replying')
  }
  const result: ChatResult = {}
  if (state.finishReason) result.finishReason = state.finishReason
  if (state.usage) result.usage = withCost(opts.model, state.usage.usage, state.usage.costUsd, state.images)
  return result
}
