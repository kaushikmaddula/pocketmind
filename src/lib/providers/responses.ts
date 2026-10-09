import { withCost, type CacheUsage } from '@/lib/cost'
import type { ModelInfo, ProviderId } from '@/lib/types'
import { CitationList } from './citations'
import type { ContentPart } from './content'
import { ProviderError, parseErrorBody, providerError, type ErrorInfo } from './errors'
import { IdleWatch, readError, send, streamEvents } from './http'
import type { ChatResult, StreamCallbacks } from './types'
import { addCacheCounts, isObj, num, parseJson, str, type Json } from './util'

export type ResponsesContent =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string }
  | { type: 'input_file'; filename: string; file_data: string }
  | { type: 'output_text'; text: string }

export function toResponsesPart(part: ContentPart): ResponsesContent {
  if (part.type === 'text') return { type: 'input_text', text: part.text }
  if (part.type === 'image') return { type: 'input_image', image_url: part.dataUrl }
  return { type: 'input_file', filename: part.name, file_data: part.dataUrl }
}

export interface ParsedResponsesUsage {
  usage: CacheUsage
  costUsd?: number
}

/** Responses API usage. Handles xAI `cost_in_usd_ticks` (1e10 per USD) and reasoning reported outside output_tokens. */
export function parseResponsesUsage(raw: unknown): ParsedResponsesUsage | undefined {
  if (!isObj(raw)) return undefined
  const usage: CacheUsage = {}
  const input = num(raw.input_tokens)
  let output = num(raw.output_tokens)
  const total = num(raw.total_tokens)
  const details = isObj(raw.output_tokens_details) ? raw.output_tokens_details : {}
  const reasoning = num(details.reasoning_tokens)
  if (output !== undefined && reasoning && input !== undefined && total !== undefined && total >= input + output + reasoning) {
    output += reasoning
  }
  if (input !== undefined) usage.inputTokens = input
  if (output !== undefined) usage.outputTokens = output
  if (reasoning) usage.reasoningTokens = reasoning
  addCacheCounts(usage, raw.input_tokens_details)
  const ticks = num(raw.cost_in_usd_ticks)
  const nano = num(raw.cost_in_nano_usd)
  const costUsd = ticks !== undefined ? ticks / 1e10 : nano !== undefined ? nano / 1e9 : undefined
  return costUsd === undefined ? { usage } : { usage, costUsd }
}

/** OpenAI `{ type: 'error', message, code }`, xAI `{ type: 'error', status, error: {...} }` or bare `{ code, error: '...' }`. */
function streamErrorInfo(data: Json): ErrorInfo {
  const info = data.error !== undefined && data.error !== null ? parseErrorBody(data) : { message: str(data.message), code: str(data.code), param: str(data.param) }
  const status = num(data.status)
  return status !== undefined && info.status === undefined ? { ...info, status } : info
}

export interface ResponsesStreamOptions {
  provider: ProviderId
  url: string
  headers: Record<string, string>
  body: Json
  model: ModelInfo
  signal?: AbortSignal
  /** see ChatRequest.idleTimeoutMs */
  idleTimeoutMs?: number
  /** USD per billed web search call, used only when the provider doesn't report the request's cost */
  searchCallUsd?: number
  /** Return an error to throw instead of the default ProviderError (e.g. a retry marker). */
  mapError?(info: ErrorInfo, status: number | undefined, emitted: boolean): Error | undefined
}

/** Streams a `/responses` request (OpenAI, and xAI when server-side tools are needed). */
export async function streamResponsesApi(
  opts: ResponsesStreamOptions,
  cb: StreamCallbacks,
  emitted: { any: boolean } = { any: false },
): Promise<ChatResult> {
  const watch = new IdleWatch(opts.provider, opts.signal, opts.idleTimeoutMs)
  try {
    return await runResponses(opts, cb, emitted, watch)
  } finally {
    watch.stop()
  }
}

async function runResponses(opts: ResponsesStreamOptions, cb: StreamCallbacks, emitted: { any: boolean }, watch: IdleWatch): Promise<ChatResult> {
  const { provider, signal } = opts
  const res = await send(provider, opts.url, { method: 'POST', headers: opts.headers, body: JSON.stringify(opts.body), signal }, watch)
  if (!res.ok) {
    const { error, info } = await readError(provider, res)
    throw opts.mapError?.(info, res.status, emitted.any) ?? error
  }
  const citations = new CitationList()
  const searches = new Set<string>()
  let usage: ParsedResponsesUsage | undefined
  let finishReason: string | undefined
  let lastReasoningPart: string | undefined

  const notify = (changed: boolean) => {
    if (changed) cb.onCitations?.(citations.list)
  }
  const trackItem = (item: unknown): boolean => {
    if (!isObj(item)) return false
    if (item.type === 'web_search_call') {
      const action = isObj(item.action) ? str(item.action.type) : undefined
      if ((!action || action === 'search') && item.status !== 'failed') searches.add(str(item.id) ?? `#${searches.size}`)
      return false
    }
    if (item.type !== 'message' || !Array.isArray(item.content)) return false
    let changed = false
    for (const part of item.content) if (isObj(part)) changed = citations.addAnnotations(part.annotations) || changed
    return changed
  }

  for await (const event of streamEvents(provider, res, signal, watch)) {
    if (event.data === '[DONE]') break
    const data = parseJson(event.data)
    if (!isObj(data)) continue
    const type = str(data.type) ?? event.event
    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
      const delta = str(data.delta)
      if (delta) {
        emitted.any = true
        cb.onText(delta)
      }
    } else if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
      const delta = str(data.delta)
      if (!delta) continue
      const part = `${String(data.item_id)}:${String(data.summary_index ?? data.content_index ?? 0)}`
      const sep = lastReasoningPart !== undefined && part !== lastReasoningPart ? '\n\n' : ''
      lastReasoningPart = part
      emitted.any = true
      cb.onReasoning?.(sep + delta)
    } else if (type === 'response.output_text.annotation.added') {
      notify(citations.addAnnotation(data.annotation))
    } else if (type === 'response.output_text.done') {
      notify(citations.addAnnotations(data.annotations))
    } else if (type === 'response.content_part.done') {
      notify(isObj(data.part) && citations.addAnnotations(data.part.annotations))
    } else if (type === 'response.output_item.done') {
      notify(trackItem(data.item))
    } else if (type === 'response.completed' || type === 'response.incomplete') {
      const response = isObj(data.response) ? data.response : {}
      let changed = false
      for (const item of Array.isArray(response.output) ? response.output : []) changed = trackItem(item) || changed
      // xAI also lists every source it looked at; only used when nothing was cited inline.
      if (citations.size === 0) changed = citations.addSources(response.citations) || changed
      notify(changed)
      usage = parseResponsesUsage(response.usage)
      if (type === 'response.completed') {
        finishReason = 'stop'
      } else {
        const reason = isObj(response.incomplete_details) ? str(response.incomplete_details.reason) : undefined
        finishReason = reason === 'max_output_tokens' ? 'length' : (reason ?? 'incomplete')
      }
      break
    } else if (type === 'response.failed') {
      const response = isObj(data.response) ? data.response : {}
      throw providerError(provider, parseErrorBody({ error: isObj(response.error) ? response.error : {} }))
    } else if (type === 'error' || (!str(data.type) && data.error !== undefined && data.error !== null)) {
      const info = streamErrorInfo(data)
      throw opts.mapError?.(info, undefined, emitted.any) ?? providerError(provider, info)
    }
  }
  if (signal?.aborted) throw new ProviderError(provider, 'aborted', 'Stopped')
  const result: ChatResult = {}
  if (finishReason) result.finishReason = finishReason
  if (usage) {
    const fees = (opts.searchCallUsd ?? 0) * searches.size
    result.usage = withCost(opts.model, usage.usage, usage.costUsd, 0, fees)
  }
  return result
}
