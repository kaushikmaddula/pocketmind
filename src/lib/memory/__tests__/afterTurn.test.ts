import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onTurnComplete } from '@/lib/afterTurn'
import { getModel, pickHelperModel } from '@/lib/catalog'
import { db } from '@/lib/db'
import { completeText, ProviderError, type ChatRequest } from '@/lib/providers'
import { updateSettings } from '@/lib/settings'
import { NEW_CHAT_TITLE, type Conversation, type Message, type ModelInfo } from '@/lib/types'
import { TITLE_SYSTEM_PROMPT } from '../prompts'

vi.mock('@/lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers')>()),
  completeText: vi.fn(),
}))
vi.mock('@/lib/catalog', () => ({ getModel: vi.fn(), pickHelperModel: vi.fn() }))

const mockComplete = vi.mocked(completeText)
const API_KEY = 'sk-or-v1-supersecret999'

const helperModel: ModelInfo = {
  key: 'openrouter:mini',
  provider: 'openrouter',
  id: 'mini',
  name: 'Mini',
  inputModalities: ['text'],
  outputModalities: ['text'],
  supportsReasoning: false,
  supportsTools: false,
  kind: 'chat',
}

const isTitleCall = (req: ChatRequest) => req.messages[0]?.content === TITLE_SYSTEM_PROMPT
const titleCalls = () => mockComplete.mock.calls.filter(([req]) => isTitleCall(req)).length
const memoryCalls = () => mockComplete.mock.calls.filter(([req]) => !isTitleCall(req)).length

async function seed(overrides: Partial<Conversation> = {}) {
  const conversation: Conversation = {
    id: 'c1',
    title: NEW_CHAT_TITLE,
    modelKey: 'openrouter:big',
    memoryEnabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
  const messages: Message[] = [
    { id: 'u1', conversationId: 'c1', role: 'user', content: 'Can you help me plan a two week trip across Japan in spring?', status: 'done', createdAt: 1 },
    { id: 'a1', conversationId: 'c1', role: 'assistant', content: 'Sure! Spring is cherry blossom season.', status: 'done', createdAt: 2 },
  ]
  await db.conversations.add(conversation)
  await db.messages.bulkAdd(messages)
}

const title = async () => (await db.conversations.get('c1'))?.title

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.mocked(getModel).mockResolvedValue(helperModel)
  vi.mocked(pickHelperModel).mockReturnValue(undefined)
  await updateSettings({ keys: { openrouter: API_KEY }, helperModelKey: helperModel.key })
  mockComplete.mockImplementation(async (req) => (isTitleCall(req) ? '"Japan Spring Trip!" 🌸' : '{"add":["Planning a trip to Japan"]}'))
})

describe('onTurnComplete', () => {
  it('titles a new chat and learns memories in parallel', async () => {
    await seed()
    await onTurnComplete('c1', 'a1')

    expect(await title()).toBe('Japan Spring Trip')
    expect(titleCalls()).toBe(1)
    expect(memoryCalls()).toBe(1)
    expect((await db.memories.toArray()).map((m) => m.text)).toEqual(['Planning a trip to Japan'])
    expect((await db.messages.get('a1'))?.memoryUpdated).toBe(true)
    const titleReq = mockComplete.mock.calls.find(([req]) => isTitleCall(req))![0]
    expect(titleReq.maxOutputTokens).toBeLessThanOrEqual(300)
    expect(titleReq.messages[1]!.content).toContain('two week trip across Japan')
  })

  it('falls back to the first message and never throws when the helper fails', async () => {
    await seed()
    mockComplete.mockRejectedValue(new ProviderError('openrouter', 'invalid_key', `Bad key ${API_KEY}`, 401))

    await expect(onTurnComplete('c1', 'a1')).resolves.toBeUndefined()

    expect(await title()).toBe('Can you help me plan a two week trip…')
    expect(await db.memories.count()).toBe(0)
    const warn = vi.mocked(console.warn)
    expect(warn).toHaveBeenCalled()
    expect(warn.mock.calls.flat().join(' ')).not.toContain(API_KEY)
  })

  it('uses the fallback title and skips learning without a helper', async () => {
    await seed()
    await updateSettings({ keys: {} })
    await onTurnComplete('c1', 'a1')
    expect(await title()).toBe('Can you help me plan a two week trip…')
    expect(mockComplete).not.toHaveBeenCalled()
  })

  it('does not learn in incognito chats', async () => {
    await seed({ memoryEnabled: false })
    await onTurnComplete('c1', 'a1')
    expect(titleCalls()).toBe(1)
    expect(memoryCalls()).toBe(0)
  })

  it('respects the global memory and auto-learn switches', async () => {
    await seed({ title: 'Already titled' })
    await updateSettings({ autoMemory: false })
    await onTurnComplete('c1', 'a1')
    await updateSettings({ autoMemory: true, memoryEnabled: false })
    await onTurnComplete('c1', 'a1')
    expect(mockComplete).not.toHaveBeenCalled()
    expect(await title()).toBe('Already titled')
  })

  it('deduplicates concurrent runs for the same conversation', async () => {
    await seed()
    await Promise.all([onTurnComplete('c1', 'a1'), onTurnComplete('c1', 'a1'), onTurnComplete('c1', 'a1')])
    expect(titleCalls()).toBe(1)
    expect(memoryCalls()).toBe(1)
  })

  it('serializes overlapping turns so the title is only generated once', async () => {
    await seed()
    await db.messages.bulkAdd([
      { id: 'u2', conversationId: 'c1', role: 'user', content: 'And Kyoto?', status: 'done', createdAt: 3 },
      { id: 'a2', conversationId: 'c1', role: 'assistant', content: 'Kyoto is lovely.', status: 'done', createdAt: 4 },
    ])
    await Promise.all([onTurnComplete('c1', 'a1'), onTurnComplete('c1', 'a2')])
    expect(titleCalls()).toBe(1)
    expect(memoryCalls()).toBe(2)
  })

  it('does not overwrite a title the user set while generating', async () => {
    await seed()
    mockComplete.mockImplementation(async (req) => {
      if (!isTitleCall(req)) return '{}'
      await db.conversations.update('c1', { title: 'My trip' })
      return 'Japan Spring Trip'
    })
    await onTurnComplete('c1', 'a1')
    expect(await title()).toBe('My trip')
  })

  it('ignores unknown conversations', async () => {
    await expect(onTurnComplete('missing', 'x')).resolves.toBeUndefined()
    expect(mockComplete).not.toHaveBeenCalled()
  })
})
