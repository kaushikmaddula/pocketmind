import { onTurnComplete } from '@/lib/afterTurn'
import { db } from '@/lib/db'
import { newId } from '@/lib/id'
import { touchRecentModel } from '@/lib/settings'
import { NEW_CHAT_TITLE, type Conversation, type Message, type ModelInfo, type Usage } from '@/lib/types'

const TITLE_WORDS = 6
const TITLE_MAX_CHARS = 60

/** First ~6 words of the prompt, with an ellipsis when cut. */
export function titleFromPrompt(prompt: string, maxWords = TITLE_WORDS): string {
  const words = prompt.replace(/[#>*`]+/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return NEW_CHAT_TITLE
  let title = words.slice(0, maxWords).join(' ')
  let cut = words.length > maxWords
  if (title.length > TITLE_MAX_CHARS) {
    title = title.slice(0, TITLE_MAX_CHARS)
    cut = true
  }
  return cut ? `${title.replace(/[\s,.;:!?-]+$/, '')}…` : title
}

export interface ContinuationInput {
  prompt: string
  model: Pick<ModelInfo, 'key'>
  answer: { content: string; reasoning?: string; usage?: Usage }
  now?: number
}

export interface Continuation {
  conversation: Conversation
  messages: [user: Message, assistant: Message]
}

/** Pure: the conversation + user/assistant pair that turn one compared answer into a normal chat. */
export function buildContinuation({ prompt, model, answer, now = Date.now() }: ContinuationInput, makeId: () => string = newId): Continuation {
  const conversationId = makeId()
  const conversation: Conversation = {
    id: conversationId,
    title: titleFromPrompt(prompt),
    modelKey: model.key,
    memoryEnabled: true,
    createdAt: now,
    updatedAt: now,
  }
  const user: Message = { id: makeId(), conversationId, role: 'user', content: prompt, status: 'done', createdAt: now }
  const assistant: Message = {
    id: makeId(),
    conversationId,
    role: 'assistant',
    content: answer.content,
    modelKey: model.key,
    status: 'done',
    createdAt: now + 1,
    ...(answer.reasoning ? { reasoning: answer.reasoning } : {}),
    ...(answer.usage ? { usage: answer.usage } : {}),
  }
  return { conversation, messages: [user, assistant] }
}

/** Saves the continuation, bumps the model in recents and returns the new conversation id. */
export async function continueInChat(input: ContinuationInput): Promise<string> {
  const { conversation, messages } = buildContinuation(input)
  await db.transaction('rw', db.conversations, db.messages, async () => {
    await db.conversations.add(conversation)
    await db.messages.bulkAdd(messages)
  })
  await touchRecentModel(input.model.key).catch(() => undefined)
  // Same post-turn work a normal chat gets (auto-memory); the title is already set.
  void onTurnComplete(conversation.id, messages[1].id).catch(() => undefined)
  return conversation.id
}
