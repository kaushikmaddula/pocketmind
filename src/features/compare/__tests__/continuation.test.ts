import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onTurnComplete } from '@/lib/afterTurn'
import { db, messagesFor } from '@/lib/db'
import { getSettings, updateSettings } from '@/lib/settings'
import { NEW_CHAT_TITLE } from '@/lib/types'
import { buildContinuation, continueInChat, titleFromPrompt } from '../continuation'

vi.mock('@/lib/afterTurn', () => ({ onTurnComplete: vi.fn() }))

describe('titleFromPrompt', () => {
  it('keeps short prompts as they are', () => {
    expect(titleFromPrompt('  Explain   black holes ')).toBe('Explain black holes')
  })

  it('cuts to the first six words with an ellipsis', () => {
    expect(titleFromPrompt('What is the best way to learn Spanish quickly?')).toBe('What is the best way to…')
    expect(titleFromPrompt('One two three four five six, seven')).toBe('One two three four five six…')
  })

  it('caps very long words and strips markdown markers', () => {
    expect(titleFromPrompt('x'.repeat(100))).toBe(`${'x'.repeat(60)}…`)
    expect(titleFromPrompt('## **Bold** idea')).toBe('Bold idea')
  })

  it('falls back to the default title', () => {
    expect(titleFromPrompt('   ')).toBe(NEW_CHAT_TITLE)
  })
})

describe('buildContinuation', () => {
  it('creates the conversation, the prompt and the chosen answer', () => {
    let n = 0
    const { conversation, messages } = buildContinuation(
      {
        prompt: 'Compare cats and dogs as pets for a small flat',
        model: { key: 'openai:gpt-5' },
        answer: { content: 'Cats.', reasoning: 'Small space…', usage: { inputTokens: 10, outputTokens: 3, costUsd: 0.001 } },
        now: 1000,
      },
      () => `id${++n}`,
    )
    expect(conversation).toEqual({
      id: 'id1',
      title: 'Compare cats and dogs as pets…',
      modelKey: 'openai:gpt-5',
      memoryEnabled: true,
      createdAt: 1000,
      updatedAt: 1000,
    })
    expect(messages).toEqual([
      { id: 'id2', conversationId: 'id1', role: 'user', content: 'Compare cats and dogs as pets for a small flat', status: 'done', createdAt: 1000 },
      {
        id: 'id3',
        conversationId: 'id1',
        role: 'assistant',
        content: 'Cats.',
        reasoning: 'Small space…',
        usage: { inputTokens: 10, outputTokens: 3, costUsd: 0.001 },
        modelKey: 'openai:gpt-5',
        status: 'done',
        createdAt: 1001,
      },
    ])
  })

  it('omits empty reasoning and missing usage', () => {
    const { messages } = buildContinuation({ prompt: 'Hi', model: { key: 'xai:grok' }, answer: { content: 'Hello', reasoning: '' } })
    expect(messages[1]).not.toHaveProperty('reasoning')
    expect(messages[1]).not.toHaveProperty('usage')
  })
})

describe('continueInChat', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.mocked(onTurnComplete).mockResolvedValue()
    await Promise.all([db.conversations.clear(), db.messages.clear(), db.settings.clear()])
    await updateSettings({ recentModelKeys: ['xai:grok'] })
  })

  it('saves the chat, bumps the model in recents and runs the post-turn work', async () => {
    const id = await continueInChat({ prompt: 'Tell me a joke', model: { key: 'openai:gpt-5' }, answer: { content: 'Knock knock.' } })

    expect(await db.conversations.get(id)).toMatchObject({ title: 'Tell me a joke', modelKey: 'openai:gpt-5', memoryEnabled: true })
    const [user, assistant] = await messagesFor(id)
    expect(user).toMatchObject({ role: 'user', content: 'Tell me a joke', status: 'done' })
    expect(assistant).toMatchObject({ role: 'assistant', content: 'Knock knock.', modelKey: 'openai:gpt-5', status: 'done' })
    expect((await getSettings()).recentModelKeys).toEqual(['openai:gpt-5', 'xai:grok'])
    expect(onTurnComplete).toHaveBeenCalledWith(id, assistant!.id)
  })
})
