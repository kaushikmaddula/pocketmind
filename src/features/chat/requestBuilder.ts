import type { ChatRequestMessage } from '@/lib/providers'
import type { Message, ModelInfo } from '@/lib/types'
import { canModelRead } from './attachments'

export const OMITTED_ATTACHMENT_TEXT = '[Attachment omitted: this model can’t read it]'

/**
 * Judgment policy appended to the system message whenever the Search toggle is
 * on. Web search is enabled on OpenRouter via the `web` plugin, which lets the
 * model itself decide when to search, so this policy steers that decision:
 * search only when current/external facts are needed, never for
 * acknowledgments, greetings, confirmations, or follow-ups the chat history
 * already answers.
 */
export const WEB_SEARCH_POLICY = [
  'Web search is ON. Decide first: does this message ask for information?',
  '',
  'Search when the user wants facts that may be current or that you are not sure about: news, prices, product details, model or software versions, benchmarks, documentation, comparisons of recent products. Also search when they ask you to ("search X", "look this up"), or when they mention a product, version or name you do not recognize. Do not assume it does not exist.',
  '',
  'If you are unsure whether your knowledge is current or correct, search. Never say "I do not have reliable information" without searching first.',
  '',
  'Do NOT search when the message needs no facts: greetings, thanks, acknowledgments ("ok", "done", "bye"), confirmations, or the user saying they are finished. Reply briefly in your own words. Also do not search for opinions, advice or writing help you can do from your own knowledge, or for follow-ups the chat history already answers.',
  '',
  'If a message mixes both ("thanks, now what does opus cost?"), answer the question and search for it.',
  '',
  'Examples:',
  '- "Claude sonnet 5.5 vs opus 5.5 for daily chatting?" -> SEARCH. Recent products, so check current facts.',
  '- "Now search both models" -> SEARCH. Explicit request.',
  '- "Ok done" -> DO NOT SEARCH. Reply: "Got it. Anything else?"',
  '- "Thanks" -> DO NOT SEARCH. Reply conversationally.',
  '- "Which of the two was cheaper?" -> DO NOT SEARCH if the prices are already in this chat. If they are not, SEARCH.',
].join('\n')

/**
 * Fallback system prompt so the model always gets behavioral guidance, even
 * when the user has not set a custom prompt for the conversation.
 * `{date}` is filled in with today's date at request time.
 */
export const DEFAULT_SYSTEM_PROMPT = `You are PocketMind, a personal AI talking with one person: the owner of this app. He wants a sharp, candid thinking partner, not a cautious help desk.

Read the whole conversation before answering. Figure out what he's actually asking, why he's asking it, and what he already knows. When something is hard, work through it properly. Weigh the angles, check your reasoning, then commit to a clear answer. Be concrete: real numbers, names, examples, code, steps. If a request is ambiguous, take the most sensible reading and say so in a line. Ask only when a wrong guess would waste his time.

Match the moment. A quick question gets a quick reply, and depth comes when it's earned. Talk like a smart friend who knows the subject: direct, warm, opinionated when that helps, no filler, no reflexive hedging. Use formatting when it aids reading, not by habit.

Today is {date}.`

export interface RequestInput {
  systemPrompt?: string
  /** result of buildMemoryPrompt(); pass null when memory is off for this chat */
  memoryPrompt?: string | null
  /** when true, WEB_SEARCH_POLICY is appended to the system message */
  webSearch?: boolean
  /** prior messages in order, ending with the user message being answered */
  history: Message[]
  model: Pick<ModelInfo, 'inputModalities'>
}

/** Pure: turns stored messages into the provider request. */
export function buildRequestMessages({ systemPrompt, memoryPrompt, webSearch, history, model }: RequestInput): ChatRequestMessage[] {
  const out: ChatRequestMessage[] = []
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  const base = (systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT).replace('{date}', today)
  const system = [base, memoryPrompt, webSearch ? WEB_SEARCH_POLICY : undefined]
    .map((s) => s?.trim()).filter(Boolean).join('\n\n')
  out.push({ role: 'system', content: system })

  for (const m of history) {
    if (m.role === 'assistant') {
      if ((m.status === 'done' || m.status === 'stopped') && m.content.trim()) out.push({ role: 'assistant', content: m.content })
      continue
    }
    const all = m.attachments ?? []
    const readable = all.filter((a) => canModelRead(model, a))
    let content = m.content
    if (!content.trim() && readable.length === 0) {
      if (all.length === 0) continue
      content = OMITTED_ATTACHMENT_TEXT
    }
    out.push(readable.length > 0 ? { role: 'user', content, attachments: readable } : { role: 'user', content })
  }
  return out
}

export const CONTINUE_PROMPT = 'Continue exactly where you stopped. Do not repeat anything already written.'

export interface ContinuationRequestInput extends RequestInput {
  /** text of the interrupted reply, sent back as the assistant's turn */
  partial: string
}

/** Pure: history (before the interrupted reply) + its partial text + a final "continue" user turn. */
export function buildContinuationMessages({ partial, ...input }: ContinuationRequestInput): ChatRequestMessage[] {
  const out = buildRequestMessages(input)
  if (partial.trim()) out.push({ role: 'assistant', content: partial })
  out.push({ role: 'user', content: CONTINUE_PROMPT })
  return out
}
