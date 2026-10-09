import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getModel, pickHelperModel } from '@/lib/catalog'
import { db } from '@/lib/db'
import { completeText, ProviderError } from '@/lib/providers'
import { updateSettings } from '@/lib/settings'
import type { Conversation, Memory, Message, ModelInfo } from '@/lib/types'
import { extractMemories, rememberFromMessage } from '../extract'
import { resolveHelper } from '../helper'
import { EXTRACT_SYSTEM_PROMPT } from '../prompts'

vi.mock('@/lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers')>()),
  completeText: vi.fn(),
}))
vi.mock('@/lib/catalog', () => ({ getModel: vi.fn(), pickHelperModel: vi.fn() }))

const mockComplete = vi.mocked(completeText)
const mockGetModel = vi.mocked(getModel)
const mockPick = vi.mocked(pickHelperModel)

function model(overrides: Partial<ModelInfo> = {}): ModelInfo {
  return {
    key: 'openrouter:mini',
    provider: 'openrouter',
    id: 'mini',
    name: 'Mini',
    inputModalities: ['text'],
    outputModalities: ['text'],
    supportsReasoning: false,
    supportsTools: false,
    kind: 'chat',
    ...overrides,
  }
}

const conversation: Conversation = { id: 'c1', title: 'Chat', modelKey: 'openrouter:big', memoryEnabled: true, createdAt: 1, updatedAt: 1 }

function msg(id: string, role: Message['role'], content: string, createdAt: number): Message {
  return { id, conversationId: 'c1', role, content, status: 'done', createdAt }
}

function mem(id: string, text: string, updatedAt: number): Memory {
  return { id, text, source: 'auto', createdAt: updatedAt, updatedAt }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mockGetModel.mockResolvedValue(model())
  mockPick.mockReturnValue(undefined)
  await updateSettings({ keys: { openrouter: 'sk-or-v1-secretkey123' }, helperModelKey: 'openrouter:mini' })
  await db.conversations.add(conversation)
  await db.messages.bulkAdd([
    msg('u0', 'user', 'Hello', 1),
    msg('a0', 'assistant', 'Hi!', 2),
    msg('u1', 'user', "I moved to Pune last month and I don't like jazz anymore", 3),
    msg('a1', 'assistant', 'Welcome to Pune!', 4),
  ])
})

describe('resolveHelper', () => {
  it('uses the configured helper model', async () => {
    const helper = await resolveHelper()
    expect(helper).toEqual({ model: model(), apiKey: 'sk-or-v1-secretkey123' })
    expect(mockGetModel).toHaveBeenCalledWith('openrouter:mini')
  })

  it('falls back to pickHelperModel over models that have a key', async () => {
    const openai = model({ key: 'openai:nano', provider: 'openai', id: 'nano' })
    const router = model({ key: 'openrouter:cheap', id: 'cheap' })
    await db.models.bulkAdd([openai, router])
    mockGetModel.mockResolvedValue(openai) // configured helper, but no OpenAI key
    mockPick.mockReturnValue(router)

    const helper = await resolveHelper()
    expect(mockPick).toHaveBeenCalledWith([router])
    expect(helper?.model.key).toBe('openrouter:cheap')
  })

  it('returns null without a usable model', async () => {
    mockGetModel.mockResolvedValue(undefined)
    expect(await resolveHelper()).toBeNull()
    mockGetModel.mockRejectedValue(new Error('boom'))
    expect(await resolveHelper()).toBeNull()
  })
})

describe('extractMemories', () => {
  it('sends the latest exchange with short ids and applies the ops', async () => {
    await db.memories.bulkAdd([mem('real-goa', 'Lives in Goa', 2), mem('real-jazz', 'Likes jazz', 1)])
    mockComplete.mockResolvedValue('```json\n{"add":["Vegetarian"],"update":[{"id":"m1","text":"Lives in Pune"}],"delete":["m2","m99"]}\n```')

    expect(await extractMemories('c1', 'a1')).toBe(true)

    const req = mockComplete.mock.calls[0]![0]
    expect(req.apiKey).toBe('sk-or-v1-secretkey123')
    expect(req.maxOutputTokens).toBe(300)
    expect(req.reasoningEffort).toBeUndefined()
    expect(req.messages[0]).toEqual({ role: 'system', content: EXTRACT_SYSTEM_PROMPT })
    const input = req.messages[1]!.content
    expect(input).toContain('[m1] Lives in Goa')
    expect(input).toContain('[m2] Likes jazz')
    expect(input).toContain("I moved to Pune last month and I don't like jazz anymore")
    expect(input).toContain('Welcome to Pune!')
    expect(input).not.toContain('Hello')

    const texts = (await db.memories.toArray()).map((m) => m.text).sort()
    expect(texts).toEqual(['Lives in Pune', 'Vegetarian'])
    expect((await db.memories.get('real-goa'))?.text).toBe('Lives in Pune')
    expect((await db.messages.get('a1'))?.memoryUpdated).toBe(true)
  })

  it('leaves everything alone when the helper finds nothing', async () => {
    mockComplete.mockResolvedValue('{"add":[],"update":[],"delete":[]}')
    expect(await extractMemories('c1', 'a1')).toBe(false)
    expect((await db.messages.get('a1'))?.memoryUpdated).toBeUndefined()
  })

  it('uses low reasoning effort and extra token room for reasoning models', async () => {
    mockGetModel.mockResolvedValue(model({ supportsReasoning: true }))
    mockComplete.mockResolvedValue('{}')
    await extractMemories('c1', 'a1')
    const req = mockComplete.mock.calls[0]![0]
    expect(req.reasoningEffort).toBe('low')
    expect(req.maxOutputTokens).toBeGreaterThan(300)
  })

  it('is a no-op without a helper', async () => {
    await updateSettings({ keys: {} })
    expect(await extractMemories('c1', 'a1')).toBe(false)
    expect(mockComplete).not.toHaveBeenCalled()
  })

  it('does not write when the chat turned incognito meanwhile', async () => {
    mockComplete.mockImplementation(async () => {
      await db.conversations.update('c1', { memoryEnabled: false })
      return '{"add":["Vegetarian"]}'
    })
    expect(await extractMemories('c1', 'a1')).toBe(false)
    expect(await db.memories.count()).toBe(0)
  })

  it('throws provider errors to the caller', async () => {
    mockComplete.mockRejectedValue(new ProviderError('openrouter', 'rate_limited', 'Slow down', 429))
    await expect(extractMemories('c1', 'a1')).rejects.toBeInstanceOf(ProviderError)
  })
})

describe('rememberFromMessage', () => {
  const message = msg('u9', 'user', 'I am vegetarian and I live in Pune with my dog Bruno', 9)

  it('distills a message into manual memories', async () => {
    mockComplete.mockResolvedValue('{"add":["Vegetarian","Lives in Pune","Has a dog named Bruno","Extra"]}')
    const saved = await rememberFromMessage(message)
    expect(saved.map((m) => m.text)).toEqual(['Vegetarian', 'Lives in Pune', 'Has a dog named Bruno'])
    expect(saved.every((m) => m.source === 'manual' && m.conversationId === 'c1')).toBe(true)
  })

  it('falls back to the message text when the helper fails', async () => {
    mockComplete.mockRejectedValue(new ProviderError('openrouter', 'network', 'offline'))
    const saved = await rememberFromMessage(message)
    expect(saved.map((m) => m.text)).toEqual([message.content])
  })

  it('falls back to the message text without a helper, capped at 280 chars', async () => {
    await updateSettings({ keys: {} })
    const saved = await rememberFromMessage({ ...message, content: 'a '.repeat(400) })
    expect(saved).toHaveLength(1)
    expect(saved[0]!.text.length).toBeLessThanOrEqual(280)
    expect(mockComplete).not.toHaveBeenCalled()
  })

  it('returns existing memories instead of duplicating', async () => {
    await db.memories.add(mem('v', 'Vegetarian', 1))
    mockComplete.mockResolvedValue('{"add":["vegetarian."]}')
    const saved = await rememberFromMessage(message)
    expect(saved.map((m) => m.id)).toEqual(['v'])
    expect(await db.memories.count()).toBe(1)
  })

  it('never stores secret-looking fallbacks', async () => {
    await updateSettings({ keys: {} })
    expect(await rememberFromMessage({ ...message, content: 'my key is sk-proj-abc123def456ghi789' })).toEqual([])
    expect(await rememberFromMessage({ ...message, content: '   ' })).toEqual([])
  })
})
