import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { buildMemoryPrompt } from '@/lib/memory'
import { ProviderError, streamChat, type ChatRequest, type StreamCallbacks } from '@/lib/providers'
import { updateSettings } from '@/lib/settings'
import type { ModelInfo, ProviderId } from '@/lib/types'
import { MISSING_KEY_CODE } from '@/features/chat/errorCopy'
import {
  addSlot,
  ensureSlots,
  removeSlot,
  replaceSlotModel,
  resetComparison,
  retrySlot,
  startComparison,
  stopAll,
  useCompareStore,
} from '../compareStore'
import { loadSavedSelection, saveSelection } from '../selection'

vi.mock('@/lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers')>()),
  streamChat: vi.fn(),
}))
vi.mock('@/lib/memory', () => ({ buildMemoryPrompt: vi.fn() }))

const stream = vi.mocked(streamChat)

function m(provider: ProviderId, id: string): ModelInfo {
  return {
    key: `${provider}:${id}`,
    provider,
    id,
    name: id,
    inputModalities: ['text'],
    outputModalities: ['text'],
    supportsReasoning: false,
    supportsTools: false,
    kind: 'chat',
  }
}

const gpt = m('openai', 'gpt')
const grok = m('xai', 'grok')
const claude = m('openrouter', 'claude')

function echo() {
  stream.mockImplementation(async (req: ChatRequest, cb: StreamCallbacks) => {
    cb.onText(`answer from ${req.model.id}`)
    return { usage: { inputTokens: 5, outputTokens: 5, costUsd: 0.001 } }
  })
}

/** Streams one chunk, then waits until aborted. */
function hang() {
  stream.mockImplementation(
    (req: ChatRequest, cb: StreamCallbacks) =>
      new Promise((_resolve, reject) => {
        cb.onText(`partial ${req.model.id}`)
        req.signal?.addEventListener('abort', () => reject(new ProviderError(req.model.provider, 'aborted', 'Stopped')))
      }),
  )
}

const state = () => useCompareStore.getState()
const resultFor = (model: ModelInfo) => {
  const slot = state().slots.find((s) => s.model.key === model.key)!
  return state().results[slot.id]
}

beforeEach(async () => {
  vi.clearAllMocks()
  stream.mockReset()
  vi.mocked(buildMemoryPrompt).mockResolvedValue('Known facts: likes tea')
  localStorage.clear()
  await db.settings.clear()
  await updateSettings({ keys: { openai: 'sk-1', xai: 'xai-1', openrouter: 'sk-or-1' }, memoryEnabled: true, onboarded: true })
  resetComparison()
  useCompareStore.setState({ slots: [] })
  ensureSlots([gpt, grok, claude], { keys: { openai: 'sk-1', xai: 'xai-1' }, favoriteModelKeys: ['openai:gpt', 'xai:grok'], recentModelKeys: [] })
})

describe('compare store', () => {
  it('picks initial models once and persists them', () => {
    expect(state().slots.map((s) => s.model.key)).toEqual(['openai:gpt', 'xai:grok'])
    expect(loadSavedSelection()).toEqual(['openai:gpt', 'xai:grok'])
    ensureSlots([claude], { keys: { openrouter: 'sk-or' }, favoriteModelKeys: [], recentModelKeys: [] })
    expect(state().slots.map((s) => s.model.key)).toEqual(['openai:gpt', 'xai:grok'])
  })

  it('restores the saved selection on a fresh start', () => {
    saveSelection(['openrouter:claude', 'openai:gpt'])
    useCompareStore.setState({ slots: [] })
    ensureSlots([gpt, grok, claude], { keys: { openai: 'sk', xai: 'x', openrouter: 'o' }, favoriteModelKeys: ['xai:grok'], recentModelKeys: [] })
    expect(state().slots.map((s) => s.model.key)).toEqual(['openrouter:claude', 'openai:gpt'])
  })

  it('runs every model in parallel with the memory prompt', async () => {
    echo()
    await startComparison('  Hi there  ')
    expect(state().prompt).toBe('Hi there')
    expect(stream).toHaveBeenCalledTimes(2)
    for (const [req] of stream.mock.calls) {
      expect(req.messages).toEqual([
        { role: 'system', content: 'Known facts: likes tea' },
        { role: 'user', content: 'Hi there' },
      ])
    }
    expect(resultFor(gpt)).toMatchObject({ status: 'done', content: 'answer from gpt', usage: { costUsd: 0.001 } })
    expect(resultFor(grok)).toMatchObject({ status: 'done', content: 'answer from grok' })
    expect(resultFor(gpt)?.totalMs).toBeGreaterThanOrEqual(0)
  })

  it('skips the memory prompt when memory is off', async () => {
    echo()
    await updateSettings({ memoryEnabled: false })
    await startComparison('Hi')
    expect(buildMemoryPrompt).not.toHaveBeenCalled()
    expect(stream.mock.calls[0]![0].messages).toEqual([{ role: 'user', content: 'Hi' }])
  })

  it('shows a missing key on that model only', async () => {
    echo()
    await updateSettings({ keys: { openai: 'sk-1' } })
    await startComparison('Hi')
    expect(resultFor(gpt)?.status).toBe('done')
    expect(resultFor(grok)).toMatchObject({ status: 'error', errorCode: MISSING_KEY_CODE })
  })

  it('stops every running model and keeps partial answers', async () => {
    hang()
    const run = startComparison('Hi')
    await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(2))
    expect(resultFor(gpt)?.status).toBe('streaming')
    stopAll()
    await run
    expect(resultFor(gpt)).toMatchObject({ status: 'stopped', content: 'partial gpt' })
    expect(resultFor(grok)).toMatchObject({ status: 'stopped', content: 'partial grok' })
  })

  it('retries a single model', async () => {
    echo()
    await startComparison('Hi')
    const slot = state().slots[1]!
    const before = state().results[slot.id]!.runId
    await retrySlot(slot.id)
    expect(stream).toHaveBeenCalledTimes(3)
    expect(stream.mock.calls[2]![0].model.key).toBe('xai:grok')
    expect(state().results[slot.id]!.runId).not.toBe(before)
  })

  it('drops the result of a swapped or removed model and persists the selection', async () => {
    echo()
    await startComparison('Hi')
    const [first, second] = state().slots
    replaceSlotModel(second!.id, claude)
    expect(state().results[second!.id]).toBeUndefined()
    expect(state().results[first!.id]?.status).toBe('done')
    expect(loadSavedSelection()).toEqual(['openai:gpt', 'openrouter:claude'])

    addSlot(grok)
    expect(state().slots).toHaveLength(3)
    removeSlot(first!.id)
    expect(state().results[first!.id]).toBeUndefined()
    expect(loadSavedSelection()).toEqual(['openrouter:claude', 'xai:grok'])

    removeSlot(second!.id)
    expect(state().slots).toHaveLength(2)
  })

  it('resets to a fresh comparison', async () => {
    echo()
    await startComparison('Hi')
    resetComparison()
    expect(state().prompt).toBe('')
    expect(state().results).toEqual({})
    expect(state().slots).toHaveLength(2)
  })
})
