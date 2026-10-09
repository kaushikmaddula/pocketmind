import type { Attachment, ModelInfo } from '@/lib/types'

/** Rough, tokenizer-free estimates: good enough to budget a request, never used for billing. */
export const CHARS_PER_TOKEN = 3.5
export const IMAGE_TOKENS = 1100
/** role + framing per message */
export const MESSAGE_OVERHEAD_TOKENS = 4

const DEFAULT_CONTEXT = 32_000
const MAX_WINDOW = 64_000
const MIN_RESERVED_OUTPUT = 4096
const SAFETY_MARGIN = 0.1

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

export function estimateTextTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/** Images ≈ 1100 tokens; PDFs by size (a typical page is ~50–100 KB and ~1.5–3k tokens). */
export function estimateAttachmentTokens(att: Pick<Attachment, 'kind' | 'mimeType' | 'size'>): number {
  if (att.kind === 'image' || att.mimeType.startsWith('image/')) return IMAGE_TOKENS
  return clamp(Math.round(att.size / 40), 500, 50_000)
}

export function estimateMessageTokens(m: { content: string; attachments?: Pick<Attachment, 'kind' | 'mimeType' | 'size'>[] }): number {
  let tokens = MESSAGE_OVERHEAD_TOKENS + estimateTextTokens(m.content)
  for (const a of m.attachments ?? []) tokens += estimateAttachmentTokens(a)
  return tokens
}

export function estimateMessagesTokens(list: readonly { content: string; attachments?: Pick<Attachment, 'kind' | 'mimeType' | 'size'>[] }[]): number {
  let total = 0
  for (const m of list) total += estimateMessageTokens(m)
  return total
}

export interface ContextBudget {
  /** context window considered (tokens) */
  window: number
  /** kept free for the reply */
  reservedOutput: number
  /** max prompt tokens */
  budget: number
}

function budgetFor(window: number, maxOutputTokens: number | undefined): ContextBudget {
  // tiny windows can't spare 4k for the reply; never reserve more than half
  const reservedOutput = Math.min(Math.max(MIN_RESERVED_OUTPUT, maxOutputTokens ?? 0), Math.floor(window / 2))
  const budget = Math.max(0, Math.floor(window - reservedOutput - window * SAFETY_MARGIN))
  return { window, reservedOutput, budget }
}

/**
 * Prompt budget for a chat: min(context, 64k) − reserved output − 10 %.
 * Capped at 64k even for huge-context models: long prompts are slow and paid for on every turn.
 */
export function contextBudget(model: Pick<ModelInfo, 'contextLength'>, maxOutputTokens?: number): ContextBudget {
  return budgetFor(Math.min(model.contextLength ?? DEFAULT_CONTEXT, MAX_WINDOW), maxOutputTokens)
}

/** The model's whole window (no 64k cap), for chats that opted out of compaction. */
export function fullContextBudget(model: Pick<ModelInfo, 'contextLength'>, maxOutputTokens?: number): ContextBudget {
  return budgetFor(model.contextLength ?? DEFAULT_CONTEXT, maxOutputTokens)
}

/**
 * Output cap to send. Large-context models get none (the provider/model default applies);
 * small-context ones get ~¼ of the window so prompt + reply always fit.
 */
export function outputCapFor(model: Pick<ModelInfo, 'contextLength' | 'kind'>): number | undefined {
  const ctx = model.contextLength
  if (model.kind === 'image' || !ctx || ctx >= 128_000) return undefined
  return clamp(Math.round(ctx / 4 / 256) * 256, 1024, 16_384)
}
