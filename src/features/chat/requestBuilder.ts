import type { ChatRequestMessage } from '@/lib/providers'
import { buildSystemMessages, continuationTail, toRequestMessages, type Clock } from '@/lib/engine'
import type { Message, ModelInfo } from '@/lib/types'

export { CONTINUE_PROMPT, DEFAULT_SYSTEM_PROMPT, OMITTED_ATTACHMENT_TEXT, WEB_SEARCH_POLICY } from '@/lib/engine'

export interface RequestInput {
  systemPrompt?: string
  /** result of buildMemoryPrompt(); pass null when memory is off for this chat */
  memoryPrompt?: string | null
  /** when true, WEB_SEARCH_POLICY is appended to the system message */
  webSearch?: boolean
  /** rolling summary of older turns (they must already be left out of `history`) */
  summary?: string | null
  /** prior messages in order, ending with the user message being answered */
  history: Message[]
  model: Pick<ModelInfo, 'inputModalities'>
  clock?: Clock
}

/**
 * Pure: turns stored messages into the provider request: a stable system message (instructions + date), a volatile
 * one (time, memories, summary, search policy), then the history. No context budgeting here: the controller uses
 * buildContext from the engine, which also trims and summarizes long chats.
 */
export function buildRequestMessages({ systemPrompt, memoryPrompt, webSearch, summary, history, model, clock }: RequestInput): ChatRequestMessage[] {
  return [...buildSystemMessages({ systemPrompt, memoryPrompt, webSearch, summary, clock }), ...toRequestMessages(history, model)]
}

export interface ContinuationRequestInput extends RequestInput {
  /** text of the interrupted reply, sent back as the assistant's turn */
  partial: string
}

/** Pure: history (before the interrupted reply) + its partial text + a final "continue" user turn. */
export function buildContinuationMessages({ partial, ...input }: ContinuationRequestInput): ChatRequestMessage[] {
  return [...buildRequestMessages(input), ...continuationTail(partial)]
}
