import type { ChatRequestMessage } from '@/lib/providers'
import type { Attachment, Message, ModelInfo } from '@/lib/types'

export const OMITTED_ATTACHMENT_TEXT = '[Attachment omitted: this model can’t read it]'
export const CONTINUE_PROMPT = 'Continue exactly where you stopped. Do not repeat anything already written.'
/** Images/PDFs are re-sent only from this many most recent user turns; older ones become a short note. */
export const ATTACHMENT_TURNS = 2

type ModelInputs = Pick<ModelInfo, 'inputModalities'>

function canRead(model: ModelInputs, attachment: Pick<Attachment, 'kind'>): boolean {
  return model.inputModalities.includes(attachment.kind)
}

/** "[Earlier image: cat.jpg]" */
export function earlierAttachmentNote(att: Pick<Attachment, 'kind' | 'name' | 'mimeType'>): string {
  const what = att.kind === 'image' ? 'image' : att.mimeType === 'application/pdf' ? 'PDF' : att.kind === 'audio' ? 'audio' : 'file'
  return `[Earlier ${what}: ${att.name}]`
}

/** Index of the oldest user message whose attachments are still sent in full. */
function attachmentCutoff(history: readonly Message[], turns: number): number {
  let seen = 0
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.role !== 'user') continue
    seen++
    if (seen >= turns) return i
  }
  return 0
}

/**
 * Stored message → request message, or null when it shouldn't be sent (failed/empty replies, empty user turns).
 * `full` = send its attachments; otherwise readable ones are replaced by "[Earlier …]" notes.
 */
export function toRequestMessage(m: Message, model: ModelInputs, full = true): ChatRequestMessage | null {
  if (m.role === 'assistant') {
    return (m.status === 'done' || m.status === 'stopped') && m.content.trim() ? { role: 'assistant', content: m.content } : null
  }
  const all = m.attachments ?? []
  const readable = all.filter((a) => canRead(model, a))
  if (!full && readable.length > 0) {
    return { role: 'user', content: [m.content.trim() ? m.content : '', ...readable.map(earlierAttachmentNote)].filter(Boolean).join('\n') }
  }
  let content = m.content
  if (!content.trim() && readable.length === 0) {
    if (all.length === 0) return null
    content = OMITTED_ATTACHMENT_TEXT
  }
  return readable.length > 0 ? { role: 'user', content, attachments: readable } : { role: 'user', content }
}

export interface MappedMessage {
  /** index in the stored history */
  index: number
  message: ChatRequestMessage
}

/** Pure: stored history → request messages, keeping which stored message each came from. */
export function mapHistory(history: readonly Message[], model: ModelInputs, attachmentTurns = ATTACHMENT_TURNS): MappedMessage[] {
  const cutoff = attachmentCutoff(history, attachmentTurns)
  const out: MappedMessage[] = []
  history.forEach((m, index) => {
    const message = toRequestMessage(m, model, index >= cutoff)
    if (message) out.push({ index, message })
  })
  return out
}

export function toRequestMessages(history: readonly Message[], model: ModelInputs, attachmentTurns = ATTACHMENT_TURNS): ChatRequestMessage[] {
  return mapHistory(history, model, attachmentTurns).map((m) => m.message)
}

/** The interrupted reply as the assistant's turn plus a final "continue" user turn. */
export function continuationTail(partial: string): ChatRequestMessage[] {
  const out: ChatRequestMessage[] = []
  if (partial.trim()) out.push({ role: 'assistant', content: partial })
  out.push({ role: 'user', content: CONTINUE_PROMPT })
  return out
}

/** Start index of every turn (a user message and the replies after it). */
export function turnStarts(history: readonly Pick<Message, 'role'>[]): number[] {
  const starts: number[] = []
  history.forEach((m, i) => {
    if (i === 0 || (m.role === 'user' && history[i - 1]?.role !== 'user')) starts.push(i)
  })
  return starts
}

/** Last user message (the prompt being answered). */
export function lastUserMessage(history: readonly Message[]): Message | undefined {
  for (let i = history.length - 1; i >= 0; i--) if (history[i]?.role === 'user') return history[i]
  return undefined
}
