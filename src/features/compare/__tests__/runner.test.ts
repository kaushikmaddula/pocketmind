import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderError, streamChat, type ChatRequest, type StreamCallbacks } from '@/lib/providers'
import type { ModelInfo } from '@/lib/types'
import { MISSING_KEY_CODE } from '@/features/chat/errorCopy'
import { compareMessages, runModel } from '../runner'

vi.mock('@/lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers')>()),
  streamChat: vi.fn(),
}))

const stream = vi.mocked(streamChat)

const model: ModelInfo = {
  key: 'openai:gpt-test',
  provider: 'openai',
  id: 'gpt-test',
  name: 'GPT Test',
  inputModalities: ['text'],
  outputModalities: ['text'],
  pricing: { inputPerMTok: 1, outputPerMTok: 2 },
  supportsReasoning: true,
  supportsTools: false,
  kind: 'chat',
}

/** Fake clock: every call advances 100ms. */
function clock() {
  let t = 0
  return () => (t += 100)
}

beforeEach(() => vi.clearAllMocks())

describe('compareMessages', () => {
  it('adds the memory prompt as a system message when present', () => {
    expect(compareMessages('Hi', 'Likes tea')).toEqual([
      { role: 'system', content: 'Likes tea' },
      { role: 'user', content: 'Hi' },
    ])
    expect(compareMessages('Hi', '  ')).toEqual([{ role: 'user', content: 'Hi' }])
    expect(compareMessages('Hi', null)).toEqual([{ role: 'user', content: 'Hi' }])
  })
})

describe('runModel', () => {
  it('streams text and reasoning, measures timings and fills in the cost', async () => {
    stream.mockImplementationOnce(async (_req: ChatRequest, cb: StreamCallbacks) => {
      cb.onReasoning?.('Hmm')
      cb.onText('Hel')
      cb.onText('lo')
      return { usage: { inputTokens: 1000, outputTokens: 500 } }
    })
    const onProgress = vi.fn()
    const controller = new AbortController()
    const out = await runModel({ model, apiKey: ' sk-1 ', prompt: 'Hi', systemPrompt: 'Facts', signal: controller.signal, onProgress, now: clock() })

    expect(out).toMatchObject({ status: 'done', content: 'Hello', reasoning: 'Hmm', ttftMs: 100, totalMs: 200 })
    expect(out.usage).toEqual({ inputTokens: 1000, outputTokens: 500, costUsd: (1000 * 1 + 500 * 2) / 1e6 })
    expect(onProgress).toHaveBeenCalledTimes(3)
    expect(onProgress).toHaveBeenLastCalledWith({ content: 'Hello', reasoning: 'Hmm', ttftMs: 100 })

    const req = stream.mock.calls[0]![0]
    expect(req).toMatchObject({ model, apiKey: 'sk-1', signal: controller.signal })
    expect(req.messages).toEqual([
      { role: 'system', content: 'Facts' },
      { role: 'user', content: 'Hi' },
    ])
  })

  it('keeps a provider-reported cost', async () => {
    stream.mockResolvedValueOnce({ usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.5 } })
    const out = await runModel({ model, apiKey: 'sk', prompt: 'Hi', signal: new AbortController().signal, onProgress: vi.fn() })
    expect(out.usage?.costUsd).toBe(0.5)
  })

  it('reports a missing key without calling the provider', async () => {
    const out = await runModel({ model, apiKey: undefined, prompt: 'Hi', signal: new AbortController().signal, onProgress: vi.fn() })
    expect(out).toMatchObject({ status: 'error', errorCode: MISSING_KEY_CODE })
    expect(stream).not.toHaveBeenCalled()
  })

  it('returns the partial answer as stopped when aborted', async () => {
    const controller = new AbortController()
    stream.mockImplementationOnce(async (_req, cb) => {
      cb.onText('Partial')
      controller.abort()
      cb.onText(' ignored')
      throw new ProviderError('openai', 'aborted', 'Stopped')
    })
    const out = await runModel({ model, apiKey: 'sk', prompt: 'Hi', signal: controller.signal, onProgress: vi.fn() })
    expect(out).toMatchObject({ status: 'stopped', content: 'Partial' })
  })

  it('maps provider failures to error results', async () => {
    stream.mockRejectedValueOnce(new ProviderError('openai', 'rate_limited', 'Slow down'))
    const out = await runModel({ model, apiKey: 'sk', prompt: 'Hi', signal: new AbortController().signal, onProgress: vi.fn() })
    expect(out).toMatchObject({ status: 'error', errorCode: 'rate_limited', error: 'Slow down' })

    stream.mockRejectedValueOnce(new Error('boom'))
    const other = await runModel({ model, apiKey: 'sk', prompt: 'Hi', signal: new AbortController().signal, onProgress: vi.fn() })
    expect(other).toMatchObject({ status: 'error', errorCode: 'unknown', error: 'boom' })
  })
})
