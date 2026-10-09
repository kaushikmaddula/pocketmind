import type { ChatRequestMessage } from '@/lib/providers'
import type { Message, ModelInfo } from '@/lib/types'
import { canModelRead } from './attachments'

export const OMITTED_ATTACHMENT_TEXT = '[Attachment omitted: this model can’t read it]'

export interface RequestInput {
  systemPrompt?: string
  /** result of buildMemoryPrompt(); pass null when memory is off for this chat */
  memoryPrompt?: string | null
  /** prior messages in order, ending with the user message being answered */
  history: Message[]
  model: Pick<ModelInfo, 'inputModalities'>
}

/** Pure: turns stored messages into the provider request. */
export function buildRequestMessages({ systemPrompt, memoryPrompt, history, model }: RequestInput): ChatRequestMessage[] {
  const out: ChatRequestMessage[] = []
  const system = [systemPrompt, memoryPrompt]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join('\n\n')
  if (system) out.push({ role: 'system', content: system })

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
