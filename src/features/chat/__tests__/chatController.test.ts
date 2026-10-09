import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, messagesFor } from '@/lib/db'
import { completeText, isRetryableError, ProviderError, streamChat, type ChatRequest, type StreamCallbacks } from '@/lib/providers'
import { buildMemoryPrompt } from '@/lib/memory'
import { onTurnComplete } from '@/lib/afterTurn'
import { getSettings, updateSettings } from '@/lib/settings'
import { NEW_CHAT_TITLE, type Message, type ModelInfo } from '@/lib/types'
import { continueReply, editAndResend, hasActiveRun, regenerate, sendMessage, stopReply } from '../chatController'
import { useChatStore } from '../chatStore'
import { CONTINUE_PROMPT, DEFAULT_SYSTEM_PROMPT } from '../requestBuilder'

vi.mock('@/lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers')>()),
  streamChat: vi.fn(),
  completeText: vi.fn(),
  isRetryableError: vi.fn(() => false),
  warmUp: vi.fn(),
}))
vi.mock('@/lib/memory', () => ({ buildMemoryPrompt: vi.fn(), rememberFromMessage: vi.fn(), addMemory: vi.fn() }))
vi.mock('@/lib/afterTurn', () => ({ onTurnComplete: vi.fn() }))

const stream = vi.mocked(streamChat)
const retryable = vi.mocked(isRetryableError)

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

const thinker: ModelInfo = { ...model, key: 'openrouter:openai/gpt-5-mini', provider: 'openrouter', id: 'openai/gpt-5-mini', supportsReasoning: true }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** first system message: "<prompt>\n\nToday is …" (no time, so it stays cacheable) */
const stable = (prompt: string) => ({ role: 'system', content: expect.stringMatching(new RegExp(`^${esc(prompt)}\\n\\nToday is [^\\n]+$`)) })
/** second system message: "Local time: …[\n\n<extra>]" */
const volatile = (extra?: string) => ({
  role: 'system',
  content: expect.stringMatching(new RegExp(`^Local time: about [^\\n]+${extra ? `\\n\\n${esc(extra)}` : ''}$`)),
})

function replyWith(chunks: string[], usage = { inputTokens: 10, outputTokens: 5 }) {
  stream.mockImplementationOnce(async (_req: ChatRequest, cb: StreamCallbacks) => {
    for (const c of chunks) cb.onText(c)
    return { usage }
  })
}

async function send(text: string, conversationId?: string, m: ModelInfo = model) {
  const turn = await sendMessage({ conversationId, model: m, text, newChat: { memoryEnabled: true } })
  if (!turn) throw new Error('send refused')
  await turn.done
  return turn.conversationId
}

beforeEach(async () => {
  vi.clearAllMocks()
  retryable.mockReturnValue(false)
  vi.mocked(buildMemoryPrompt).mockResolvedValue('Known facts: likes tea')
  vi.mocked(onTurnComplete).mockResolvedValue()
  await Promise.all([db.conversations.clear(), db.messages.clear(), db.settings.clear(), db.models.clear()])
  await updateSettings({ keys: { openai: 'sk-test', openrouter: 'sk-or-test' }, onboarded: true })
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
      stable('Be kind'),
      volatile('Known facts: likes tea'),
      { role: 'user', content: 'Hi' },
    ])
    expect(onTurnComplete).toHaveBeenCalledWith(id, assistant!.id)
    expect((await getSettings()).recentModelKeys[0]).toBe(model.key)
    expect(hasActiveRun(id)).toBe(false)
  })

  it('starts the provider request before the new rows are saved', async () => {
    const onCreated = vi.fn()
    let createdWhenRequested: number | undefined
    stream.mockImplementationOnce(async (_req, cb) => {
      createdWhenRequested = onCreated.mock.calls.length
      cb.onText('Fast')
      return { usage: { inputTokens: 1, outputTokens: 1 } }
    })
    const turn = await sendMessage({ model, text: 'Hi', newChat: { memoryEnabled: true }, onCreated })
    await turn!.done
    expect(createdWhenRequested).toBe(0)
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect((await messagesFor(turn!.conversationId))[1]).toMatchObject({ content: 'Fast', status: 'done' })
  })

  it('asks for fast routing, prompt caching per chat and an idle timeout', async () => {
    replyWith(['Ok'])
    const id = await send('Hi')
    const req = stream.mock.calls[0]![0]
    expect(req).toMatchObject({ routing: 'fastest', promptCache: true, cacheKey: id, idleTimeoutMs: 45_000 })
    expect(req.reasoningEffort).toBeUndefined()
    expect(req.maxOutputTokens).toBeUndefined()

    await updateSettings({ routing: 'cheapest' })
    replyWith(['Ok'])
    await send('Again', id)
    expect(stream.mock.calls[1]![0].routing).toBe('cheapest')
  })

  it('picks the reasoning effort per message on Auto, and honours an explicit choice', async () => {
    replyWith(['A'])
    const id = await send('What is the capital of France?', undefined, thinker)
    expect(stream.mock.calls[0]![0]).toMatchObject({ reasoningEffort: 'low', idleTimeoutMs: 90_000 })

    replyWith(['B'])
    await send('Compare these two approaches and explain the trade-offs for a small team.', id, thinker)
    expect(stream.mock.calls[1]![0]).toMatchObject({ reasoningEffort: 'medium', idleTimeoutMs: 90_000 })

    await db.conversations.update(id, { reasoningEffort: 'high' })
    replyWith(['C'])
    await send('Hi', id, thinker)
    expect(stream.mock.calls[2]![0].reasoningEffort).toBe('high')
  })

  it('asks opt-in hybrid models for no thinking on simple prompts', async () => {
    const claude: ModelInfo = { ...thinker, key: 'openrouter:anthropic/claude-sonnet-4.5', id: 'anthropic/claude-sonnet-4.5' }
    replyWith(['Hi!'])
    const id = await send('Hi', undefined, claude)
    expect(stream.mock.calls[0]![0]).toMatchObject({ reasoningEffort: 'default', idleTimeoutMs: 45_000 })
    replyWith(['Plan'])
    await send('Plan a 3 day trip to Kyoto with a budget', id, claude)
    expect(stream.mock.calls[1]![0]).toMatchObject({ reasoningEffort: 'medium', idleTimeoutMs: 90_000 })
  })

  it('sends prior turns as history and skips memory when incognito', async () => {
    replyWith(['First'])
    const turn = await sendMessage({ model, text: 'One', newChat: { memoryEnabled: false } })
    await turn!.done
    replyWith(['Second'])
    await send('Two', turn!.conversationId)

    expect(buildMemoryPrompt).not.toHaveBeenCalled()
    expect(stream.mock.calls[1]![0].messages).toEqual([
      stable(DEFAULT_SYSTEM_PROMPT),
      volatile(),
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

  it('retries a retryable failure that happened before any output', async () => {
    retryable.mockReturnValue(true)
    const overloaded = Object.assign(new ProviderError('openai', 'model_unavailable', 'Overloaded', 503), { retryAfterMs: 0 })
    stream.mockRejectedValueOnce(overloaded)
    replyWith(['Second try'])
    const id = await send('Hi')
    expect(stream).toHaveBeenCalledTimes(2)
    expect((await messagesFor(id))[1]).toMatchObject({ status: 'done', content: 'Second try' })
  })

  it('gives up after two retries', async () => {
    retryable.mockReturnValue(true)
    const down = () => Object.assign(new ProviderError('openai', 'network', 'Load failed'), { retryAfterMs: 0 })
    stream.mockRejectedValueOnce(down()).mockRejectedValueOnce(down()).mockRejectedValueOnce(down())
    const id = await send('Hi')
    expect(stream).toHaveBeenCalledTimes(3)
    expect((await messagesFor(id))[1]).toMatchObject({ status: 'error', errorCode: 'network' })
  })

  it('never retries once part of the reply arrived', async () => {
    retryable.mockReturnValue(true)
    stream.mockImplementationOnce(async (_req, cb) => {
      cb.onText('Half an ')
      throw Object.assign(new ProviderError('openai', 'network', 'Load failed'), { retryAfterMs: 0 })
    })
    const id = await send('Tell me a story')
    expect(stream).toHaveBeenCalledTimes(1)
    expect((await messagesFor(id))[1]).toMatchObject({ status: 'stopped', interrupted: true, content: 'Half an ' })
  })

  it('shows the retrying state and stops cleanly when Stop is hit while waiting', async () => {
    retryable.mockReturnValue(true)
    stream.mockRejectedValueOnce(new ProviderError('openai', 'rate_limited', 'Slow down', 429))
    const turn = await sendMessage({ model, text: 'Hi', newChat: { memoryEnabled: true } })
    const id = turn!.conversationId
    await vi.waitFor(() => expect(useChatStore.getState().live[id]?.retrying).toBe(true))
    stopReply(id)
    await turn!.done
    expect(stream).toHaveBeenCalledTimes(1)
    expect((await messagesFor(id))[1]).toMatchObject({ status: 'stopped' })
    expect(useChatStore.getState().live[id]?.retrying).toBeUndefined()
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
    expect(stream.mock.calls[1]![0].messages.slice(2)).toEqual([{ role: 'user', content: 'Hi' }])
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
    expect(stream.mock.calls[2]![0].messages.slice(2)).toEqual([{ role: 'user', content: 'Q1 edited' }])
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

  it('stores web search + assistant on creation and saves streamed citations', async () => {
    const searchModel = { ...model, supportsWebSearch: true }
    stream.mockImplementationOnce(async (_req, cb) => {
      cb.onText('See ')
      cb.onCitations?.([{ url: 'https://a.example' }])
      cb.onCitations?.([{ url: 'https://a.example' }, { url: 'https://b.example', title: 'B' }])
      return { usage: { inputTokens: 1, outputTokens: 1 } }
    })
    const turn = await sendMessage({ model: searchModel, text: 'News?', newChat: { memoryEnabled: true, webSearch: true, assistantId: 'as1' } })
    await turn!.done
    expect(await db.conversations.get(turn!.conversationId)).toMatchObject({ webSearch: true, assistantId: 'as1' })
    expect(stream.mock.calls[0]![0].webSearch).toBe(true)
    expect((await messagesFor(turn!.conversationId))[1]!.citations).toEqual([{ url: 'https://a.example' }, { url: 'https://b.example', title: 'B' }])

    // same chat (search on), but this model can't search
    replyWith(['Plain'])
    await send('Again', turn!.conversationId)
    expect(stream.mock.calls[1]![0].webSearch).toBeUndefined()
  })

  it('keeps a reply cut off by a network drop as interrupted, without an error', async () => {
    stream.mockImplementationOnce(async (_req, cb) => {
      cb.onText('Half an ')
      throw new ProviderError('openai', 'network', 'Load failed')
    })
    const id = await send('Tell me a story')
    const assistant = (await messagesFor(id))[1]
    expect(assistant).toMatchObject({ status: 'stopped', interrupted: true, content: 'Half an ' })
    expect(assistant!.error).toBeUndefined()
    expect(onTurnComplete).not.toHaveBeenCalled()
  })

  it('still reports a network error when nothing arrived', async () => {
    stream.mockRejectedValueOnce(new ProviderError('openai', 'network', 'Load failed'))
    const id = await send('Hi')
    expect((await messagesFor(id))[1]).toMatchObject({ status: 'error', errorCode: 'network' })
  })

  it('treats a stream that ends without finishing as interrupted', async () => {
    stream.mockImplementationOnce(async (_req, cb) => {
      cb.onText('Partial')
      return {}
    })
    const id = await send('Hi')
    expect((await messagesFor(id))[1]).toMatchObject({ status: 'stopped', interrupted: true, content: 'Partial' })
  })

  it('treats any transport failure after the app was hidden as an interruption', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    stream.mockImplementationOnce(async (_req, cb) => {
      visibility.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      cb.onText('So far')
      throw new ProviderError('openai', 'unknown', 'The network connection was lost.')
    })
    try {
      const id = await send('Hi')
      expect((await messagesFor(id))[1]).toMatchObject({ status: 'stopped', interrupted: true, content: 'So far' })
    } finally {
      visibility.mockRestore()
    }
  })

  it('continues an interrupted reply in the same message', async () => {
    stream.mockImplementationOnce(async (_req, cb) => {
      cb.onText('Roses are red, ')
      cb.onCitations?.([{ url: 'https://a.example' }])
      throw new ProviderError('openai', 'network', 'Load failed')
    })
    const id = await send('Write a poem')
    const partial = (await messagesFor(id))[1]!

    stream.mockImplementationOnce(async (_req, cb) => {
      cb.onText('violets are blue.')
      cb.onCitations?.([{ url: 'https://a.example' }, { url: 'https://b.example' }])
      return { usage: { inputTokens: 20, outputTokens: 6 }, finishReason: 'stop' }
    })
    await continueReply(id, partial.id, model)

    const all = await messagesFor(id)
    expect(all).toHaveLength(2)
    expect(all[1]).toMatchObject({ id: partial.id, status: 'done', content: 'Roses are red, violets are blue.' })
    expect(all[1]!.interrupted).toBeUndefined()
    expect(all[1]!.citations).toEqual([{ url: 'https://a.example' }, { url: 'https://b.example' }])
    expect(all[1]!.usage).toMatchObject({ inputTokens: 20, outputTokens: 6 })
    expect(stream.mock.calls[1]![0].messages).toEqual([
      stable(DEFAULT_SYSTEM_PROMPT),
      volatile('Known facts: likes tea'),
      { role: 'user', content: 'Write a poem' },
      { role: 'assistant', content: 'Roses are red, ' },
      { role: 'user', content: CONTINUE_PROMPT },
    ])
    expect(onTurnComplete).toHaveBeenCalledWith(id, partial.id)
  })

  it('merges usage across the original and continued request', async () => {
    replyWith(['A'], { inputTokens: 10, outputTokens: 5 })
    const id = await send('Hi')
    const reply = (await messagesFor(id))[1]!
    await db.messages.update(reply.id, { status: 'stopped', interrupted: true })
    replyWith(['B'], { inputTokens: 12, outputTokens: 3 })
    await continueReply(id, reply.id, model)
    const merged = (await messagesFor(id))[1]!
    expect(merged.content).toBe('AB')
    expect(merged.usage).toMatchObject({ inputTokens: 22, outputTokens: 8 })
    expect(merged.usage?.costUsd).toBeCloseTo((10 + 5 * 2 + 12 + 3 * 2) / 1e6)
  })
})

describe('long chats', () => {
  /** 8k context → ~3.2k-token prompt budget */
  const small: ModelInfo = { ...model, key: 'openai:gpt-small', id: 'gpt-small', contextLength: 8000 }
  const helper: ModelInfo = { ...model, key: 'openai:gpt-helper-mini', id: 'gpt-helper-mini', name: 'Helper Mini' }

  /** A chat of `turns` long exchanges (~570 tokens per message). */
  async function seedChat(turns: number): Promise<{ id: string; history: Message[] }> {
    const id = 'long-chat'
    const now = Date.now() - 100_000
    await db.conversations.add({ id, title: 'Long', modelKey: small.key, memoryEnabled: false, createdAt: now, updatedAt: now })
    const history: Message[] = []
    for (let i = 0; i < turns; i++) {
      history.push({ id: `u${i}`, conversationId: id, role: 'user', content: `Question ${i} ${'q'.repeat(2000)}`, status: 'done', createdAt: now + i * 2 })
      history.push({ id: `a${i}`, conversationId: id, role: 'assistant', content: `Answer ${i} ${'a'.repeat(2000)}`, status: 'done', createdAt: now + i * 2 + 1 })
    }
    await db.messages.bulkAdd(history)
    return { id, history }
  }

  it('summarizes the oldest turns with the helper and sends summary + recent turns', async () => {
    await db.models.put(helper)
    const { id } = await seedChat(6)
    vi.mocked(completeText).mockResolvedValueOnce('- The user asked six long questions about q.\n- Answers covered a.')
    replyWith(['Short answer'])
    await send('One more?', id, small)

    expect(completeText).toHaveBeenCalledTimes(1)
    const helperReq = vi.mocked(completeText).mock.calls[0]![0]
    expect(helperReq.model.key).toBe(helper.key)
    expect(helperReq.messages[1]?.content).toContain('Question 0')

    const conversation = await db.conversations.get(id)
    expect(conversation?.summary?.text).toContain('six long questions')
    const covered = conversation!.summary!.upToMessageId
    expect(covered).toMatch(/^a\d$/)

    const sent = stream.mock.calls[0]![0].messages
    expect(sent[0]?.content).not.toContain('six long questions')
    expect(sent[1]?.content).toContain('## Summary of earlier conversation')
    expect(sent[1]?.content).toContain('six long questions')
    expect(sent.some((m) => m.content.startsWith('Question 0'))).toBe(false)
    expect(sent.at(-1)).toEqual({ role: 'user', content: 'One more?' })
    const coveredTurns = Number(covered.slice(1)) + 1
    expect(sent).toHaveLength(2 + (6 - coveredTurns) * 2 + 1)
  })

  it('drops the oldest turns when no summary can be made', async () => {
    const { id } = await seedChat(6)
    replyWith(['Short answer'])
    await send('One more?', id, small)

    expect(completeText).not.toHaveBeenCalled()
    const sent = stream.mock.calls[0]![0].messages
    expect(sent[1]?.content).not.toContain('Summary of earlier conversation')
    expect(sent.length).toBeLessThan(2 + 12 + 1)
    expect(sent.at(-1)).toEqual({ role: 'user', content: 'One more?' })
    expect((await db.conversations.get(id))?.summary).toBeUndefined()
  })

  it('sends the whole history when auto-compaction is off and it fits the model', async () => {
    await db.models.put(helper)
    await updateSettings({ autoCompact: false })
    const big: ModelInfo = { ...small, key: 'openai:gpt-big', id: 'gpt-big', contextLength: 200_000 }
    // ~116k tokens: over the 64k-capped budget, but within the model's window
    const { id } = await seedChat(100)
    replyWith(['Ok'])
    await send('One more?', id, big)
    expect(completeText).not.toHaveBeenCalled()
    expect(stream.mock.calls[0]![0].messages).toHaveLength(2 + 200 + 1)
  })

  it('drops a summary that covered an edited message', async () => {
    const { id, history } = await seedChat(2)
    await db.conversations.update(id, { summary: { text: '- earlier notes about the first question', upToMessageId: 'a0', createdAt: 1 } })
    replyWith(['Redone'])
    await editAndResend(id, history[0]!.id, 'Edited first question', small)
    expect((await db.conversations.get(id))?.summary).toBeUndefined()
    expect(stream.mock.calls[0]![0].messages[1]?.content).not.toContain('earlier notes')
  })
})
