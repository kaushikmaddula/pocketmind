import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { completeText } from '@/lib/providers'
import { DEFAULT_SETTINGS, type Message, type ModelInfo } from '@/lib/types'
import { applySummary, buildCompactionPrompt, cleanSummary, COMPACTION_SYSTEM_PROMPT, compactionInFlight, startCompaction, waitForCompaction } from '../compaction'
import type { CompactionPlan } from '../context'

vi.mock('@/lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers')>()),
  completeText: vi.fn(),
}))

const helperModel: ModelInfo = {
  key: 'openai:gpt-mini',
  provider: 'openai',
  id: 'gpt-mini',
  name: 'Mini',
  inputModalities: ['text'],
  outputModalities: ['text'],
  supportsReasoning: false,
  supportsTools: false,
  kind: 'chat',
}
const helper = { model: helperModel, apiKey: 'sk-test' }
const settings = { ...DEFAULT_SETTINGS, keys: { openai: 'sk-test' } }

function m(id: string, role: Message['role'], content: string, extra: Partial<Message> = {}): Message {
  return { id, conversationId: 'c1', role, content, status: 'done', createdAt: Number(id.slice(1)) * 2 + (role === 'user' ? 0 : 1), ...extra }
}

const dropped = [m('u0', 'user', 'Plan a trip to Japan in April'), m('a0', 'assistant', 'Sure: Tokyo, Kyoto, Osaka.'), m('u1', 'user', 'Budget is $3000'), m('a1', 'assistant', 'Doable.')]
const plan: CompactionPlan = { drop: dropped, upToMessageId: 'a1' }

beforeEach(async () => {
  vi.mocked(completeText).mockReset()
  await Promise.all([db.conversations.clear(), db.messages.clear()])
  await db.conversations.add({ id: 'c1', title: 'Trip', modelKey: helperModel.key, memoryEnabled: true, createdAt: 1, updatedAt: 1 })
  await db.messages.bulkAdd([...dropped, m('u2', 'user', 'Which city first?')])
})

describe('buildCompactionPrompt', () => {
  it('asks to merge earlier notes with the new messages', () => {
    const { system, user } = buildCompactionPrompt('- Going to Japan', dropped)
    expect(system).toBe(COMPACTION_SYSTEM_PROMPT)
    expect(user).toContain('<earlier_notes>\n- Going to Japan\n</earlier_notes>')
    expect(user).toContain('User: Plan a trip to Japan in April')
    expect(user).toContain('Assistant: Sure: Tokyo, Kyoto, Osaka.')
    expect(user.indexOf('earlier_notes')).toBeLessThan(user.indexOf('<messages>'))
  })

  it('notes attachments, skips failed replies and clips long messages', () => {
    const image = { id: 'i', kind: 'image' as const, name: 'map.png', mimeType: 'image/png', size: 1, blob: new Blob(['x']) }
    const { user } = buildCompactionPrompt(undefined, [
      m('u0', 'user', '', { attachments: [image] }),
      m('a0', 'assistant', 'boom', { status: 'error' }),
      m('u1', 'user', `start ${'x'.repeat(10_000)} end`),
    ])
    expect(user).not.toContain('earlier_notes')
    expect(user).toContain('User: [Earlier image: map.png]')
    expect(user).not.toContain('boom')
    expect(user).toContain('start')
    expect(user).toContain('end')
    expect(user).toContain('[…]')
    expect(user.length).toBeLessThan(4000)
  })
})

describe('cleanSummary', () => {
  it('strips reasoning and wrapper chatter, and rejects empty replies', () => {
    expect(cleanSummary('<think>hmm</think>Here are the notes:\n- Japan in April, $3000')).toBe('- Japan in April, $3000')
    expect(cleanSummary('<summary>- Japan trip planning, budget $3000</summary>')).toBe('- Japan trip planning, budget $3000')
    expect(cleanSummary('  ')).toBeNull()
  })
})

describe('applySummary', () => {
  const summary = { text: '- Japan in April, $3000', upToMessageId: 'a1', createdAt: 5 }

  it('saves the summary when the chat is unchanged', async () => {
    expect(await applySummary('c1', plan, summary)).toBe(true)
    expect((await db.conversations.get('c1'))?.summary).toEqual(summary)
  })

  it('refuses when a summarized message was edited or deleted meanwhile', async () => {
    await db.messages.update('u1', { content: 'Budget is $5000' })
    expect(await applySummary('c1', plan, summary)).toBe(false)
    await db.messages.update('u1', { content: 'Budget is $3000' })
    await db.messages.delete('a0')
    expect(await applySummary('c1', plan, summary)).toBe(false)
    expect((await db.conversations.get('c1'))?.summary).toBeUndefined()
  })

  it('refuses when another summary landed first', async () => {
    await db.conversations.update('c1', { summary: { text: 'other', upToMessageId: 'a0', createdAt: 2 } })
    expect(await applySummary('c1', plan, summary)).toBe(false)
    expect(await applySummary('c1', { ...plan, baseUpToMessageId: 'a0' }, summary)).toBe(true)
  })
})

describe('startCompaction', () => {
  it('summarizes with the helper, saves it, and shares one run per chat', async () => {
    let finish!: (text: string) => void
    vi.mocked(completeText).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const first = startCompaction('c1', plan, settings, helper)
    const second = startCompaction('c1', plan, settings, helper)
    expect(second).toBe(first)
    expect(compactionInFlight('c1')).toBe(first)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    finish('- Japan in April\n- Budget $3000')
    const summary = await first
    expect(summary).toMatchObject({ text: '- Japan in April\n- Budget $3000', upToMessageId: 'a1' })
    expect((await db.conversations.get('c1'))?.summary?.text).toBe('- Japan in April\n- Budget $3000')
    expect(compactionInFlight('c1')).toBeUndefined()

    const req = vi.mocked(completeText).mock.calls[0]![0]
    expect(req.messages[0]).toEqual({ role: 'system', content: COMPACTION_SYSTEM_PROMPT })
    expect(req.model).toBe(helperModel)
  })

  it('resolves null (never rejects) when the helper fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.mocked(completeText).mockRejectedValueOnce(new Error('down'))
    expect(await startCompaction('c1', plan, settings, helper)).toBeNull()
    expect((await db.conversations.get('c1'))?.summary).toBeUndefined()
  })
})

describe('waitForCompaction', () => {
  afterEach(() => vi.useRealTimers())

  it('gives up after the deadline, or at once when aborted', async () => {
    vi.useFakeTimers()
    const never = new Promise<string>(() => undefined)
    const waiting = waitForCompaction(never, 6000)
    vi.advanceTimersByTime(5999)
    let settled = false
    void waiting.then(() => (settled = true))
    await Promise.resolve()
    expect(settled).toBe(false)
    vi.advanceTimersByTime(1)
    expect(await waiting).toBe('timeout')

    const controller = new AbortController()
    const aborted = waitForCompaction(never, 6000, controller.signal)
    controller.abort()
    expect(await aborted).toBe('timeout')
    expect(await waitForCompaction(Promise.resolve('ok'), 6000)).toBe('ok')
  })
})
