import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, messagesFor } from '@/lib/db'
import { ProviderError, streamChat, type ChatRequest, type StreamCallbacks } from '@/lib/providers'
import { buildMemoryPrompt } from '@/lib/memory'
import { onTurnComplete } from '@/lib/afterTurn'
import { getSettings, updateSettings } from '@/lib/settings'
import { NEW_CHAT_TITLE, type ModelInfo } from '@/lib/types'
import { editAndResend, hasActiveRun, regenerate, sendMessage, stopReply } from '../chatController'
import { useChatStore } from '../chatStore'

vi.mock('@/lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers')>()),
  streamChat: vi.fn(),
}))
vi.mock('@/lib/memory', () => ({ buildMemoryPrompt: vi.fn(), rememberFromMessage: vi.fn(), addMemory: vi.fn() }))
vi.mock('@/lib/afterTurn', () => ({ onTurnComplete: vi.fn() }))

const stream = vi.mocked(streamChat)

const model: ModelInfo = {
  key: 'openai:gpt-test',
  provider: 'openai',
  id: 'gpt-test',
  name: 'GPT Test',
  inputModalities: ['text'],
  outputModalities: ['text'],
  pricing: { inputPerMTok: 1, outputPerMTok: 2 },
  supportsReasoning: false,
  supportsTools: false,
  kind: 'chat',
}

function replyWith(chunks: string[], usage = { inputTokens: 10, outputTokens: 5 }) {
  stream.mockImplementationOnce(async (_req: ChatRequest, cb: StreamCallbacks) => {
    for (const c of chunks) cb.onText(c)
    return { usage }
  })
}

async function send(text: string, conversationId?: string) {
  const turn = await sendMessage({ conversationId, model, text, newChat: { memoryEnabled: true } })
  if (!turn) throw new Error('send refused')
  await turn.done
  return turn.conversationId
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(buildMemoryPrompt).mockResolvedValue('Known facts: likes tea')
  vi.mocked(onTurnComplete).mockResolvedValue()
  await Promise.all([db.conversations.clear(), db.messages.clear(), db.settings.clear()])
  await updateSettings({ keys: { openai: 'sk-test' }, onboarded: true })
  useChatStore.setState({ live: {}, drafts: {} })
})

describe('chatController', () => {
  it('creates the conversation on first send and streams a reply', async () => {
    replyWith(['Hel', 'lo!'])
    const onCreated = vi.fn()
    const turn = await sendMessage({ model, text: 'Hi', newChat: { memoryEnabled: true, systemPrompt: 'Be kind' }, onCreated })
    expect(turn).not.toBeNull()
    const id = turn!.conversationId
    expect(onCreated).toHaveBeenCalledWith(id)
    await turn!.done

    const conversation = await db.conversations.get(id)
    expect(conversation).toMatchObject({ title: NEW_CHAT_TITLE, modelKey: model.key, memoryEnabled: true, systemPrompt: 'Be kind' })

    const [user, assistant] = await messagesFor(id)
    expect(user).toMatchObject({ role: 'user', content: 'Hi', status: 'done' })
    expect(assistant).toMatchObject({ role: 'assistant', content: 'Hello!', status: 'done', modelKey: model.key })
    expect(assistant!.usage?.costUsd).toBeCloseTo((10 * 1 + 5 * 2) / 1e6)

    const req = stream.mock.calls[0]![0]
    expect(req.apiKey).toBe('sk-test')
    expect(req.messages).toEqual([
      { role: 'system', content: 'Be kind\n\nKnown facts: likes tea' },
      { role: 'user', content: 'Hi' },
    ])
    expect(onTurnComplete).toHaveBeenCalledWith(id, assistant!.id)
    expect((await getSettings()).recentModelKeys[0]).toBe(model.key)
    expect(hasActiveRun(id)).toBe(false)
  })

  it('sends prior turns as history and skips memory when incognito', async () => {
    replyWith(['First'])
    const turn = await sendMessage({ model, text: 'One', newChat: { memoryEnabled: false } })
    await turn!.done
    replyWith(['Second'])
    await send('Two', turn!.conversationId)

    expect(buildMemoryPrompt).not.toHaveBeenCalled()
    expect(stream.mock.calls[1]![0].messages).toEqual([
      { role: 'user', content: 'One' },
      { role: 'assistant', content: 'First' },
      { role: 'user', content: 'Two' },
    ])
  })

  it('records provider errors with their code', async () => {
    stream.mockRejectedValueOnce(new ProviderError('openai', 'rate_limited', 'Too many requests', 429))
    const id = await send('Hi')
    const assistant = (await messagesFor(id))[1]
    expect(assistant).toMatchObject({ status: 'error', errorCode: 'rate_limited', error: 'Too many requests' })
    expect(onTurnComplete).not.toHaveBeenCalled()
  })

  it('stops and keeps the partial reply', async () => {
    stream.mockImplementationOnce(
      (req: ChatRequest, cb: StreamCallbacks) =>
        new Promise((_resolve, reject) => {
          cb.onText('Partial')
          req.signal?.addEventListener('abort', () => reject(new ProviderError('openai', 'aborted', 'aborted')))
        }),
    )
    const turn = await sendMessage({ model, text: 'Write a lot', newChat: { memoryEnabled: true } })
    await vi.waitFor(() => expect(stream).toHaveBeenCalled())
    stopReply(turn!.conversationId)
    await turn!.done

    const assistant = (await messagesFor(turn!.conversationId))[1]
    expect(assistant).toMatchObject({ status: 'stopped', content: 'Partial' })
    expect(onTurnComplete).not.toHaveBeenCalled()
  })

  it('regenerates the last reply in place', async () => {
    replyWith(['Old'])
    const id = await send('Hi')
    replyWith(['New'])
    await regenerate(id, model)

    const all = await messagesFor(id)
    expect(all.map((m) => `${m.role}:${m.content}`)).toEqual(['user:Hi', 'assistant:New'])
  })

  it('edit-and-resend drops everything after the edited message', async () => {
    replyWith(['A1'])
    const id = await send('Q1')
    replyWith(['A2'])
    await send('Q2', id)
    const firstUser = (await messagesFor(id))[0]!

    replyWith(['A1 again'])
    await editAndResend(id, firstUser.id, 'Q1 edited', model)

    const all = await messagesFor(id)
    expect(all.map((m) => `${m.role}:${m.content}`)).toEqual(['user:Q1 edited', 'assistant:A1 again'])
  })

  it('refuses a second send while a reply is streaming', async () => {
    let finish!: () => void
    stream.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({}))))
    const first = await sendMessage({ model, text: 'One', newChat: { memoryEnabled: true } })
    const second = await sendMessage({ conversationId: first!.conversationId, model, text: 'Two' })
    expect(second).toBeNull()
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    finish()
    await first!.done
  })

  it('marks the reply as errored when the provider key is gone', async () => {
    await updateSettings({ keys: {} })
    const id = await send('Hi')
    expect((await messagesFor(id))[1]).toMatchObject({ status: 'error', errorCode: 'missing_key' })
    expect(stream).not.toHaveBeenCalled()
  })
})
