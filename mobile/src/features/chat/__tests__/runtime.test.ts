import type { BrainEvent, Message } from '@shared/protocol'
import { isBusy, mergeMessages, useChatRuntime, type LiveEntry } from '../runtime'
import { applyEvent, newTurn } from '@/api/reducer'
import { BrainError } from '@/api/errors'

const mockStream = jest.fn()
const mockData = new Map<string, unknown>()
const mockInvalidate = jest.fn()
const mockSave = jest.fn(async () => {})
jest.mock('@/state/connection', () => ({ useConnection: { getState: () => ({ client: { chat: (...a: unknown[]) => mockStream(...a), stopRun: async () => {} } }) } }))
jest.mock('@/api/queries', () => ({
  queryClient: {
    setQueryData: (key: unknown, update: (old: unknown) => unknown) => mockData.set(JSON.stringify(key), update(mockData.get(JSON.stringify(key)))),
    invalidateQueries: (...a: unknown[]) => mockInvalidate(...a),
  },
  queryKeys: { conversations: ['conversations'], conversation: (id: string) => ['conversation', id], memories: () => ['memories'], approvals: ['approvals'] },
}))
jest.mock('@/cache/db', () => ({ getCache: () => ({ dequeue: async () => {}, renameConversation: async () => {}, saveMessages: mockSave }) }))
jest.mock('@/features/device-actions/store', () => ({ useDeviceActions: {} }))
jest.mock('../message-extras', () => ({ saveExtras: () => {} }))
jest.mock('@/lib/diagnostics', () => ({ logDiagnostic: () => {} }))
jest.mock('@/state/network', () => ({ useNetwork: { getState: () => ({ online: true }) } }))
jest.mock('expo-haptics', () => ({
  impactAsync: async () => {}, notificationAsync: async () => {}, ImpactFeedbackStyle: {}, NotificationFeedbackType: {},
}))

const user: Message = { id: 'u1', conversationId: 'c', role: 'user', text: 'q', status: 'complete', createdAt: 1 }
const blank: Message = { id: 'a1', conversationId: 'c', role: 'assistant', text: '', status: 'streaming', createdAt: 2 }
const answer: Message = { ...blank, text: 'FULL ANSWER', status: 'complete' }
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms))

function entryWith(events: BrainEvent[]): LiveEntry {
  const turn = events.reduce((t, e) => applyEvent(t, e), newTurn('c', 'a1'))
  return { key: 'c', turn, request: { text: 'q' }, files: [], phase: turn.finished ? 'done' : 'streaming' }
}

describe('mergeMessages', () => {
  it('keeps a finished answer on screen while the saved copy is still blank', () => {
    const merged = mergeMessages([user, blank], entryWith([{ type: 'text', delta: 'FULL ANSWER' }, { type: 'done', message: answer }]))
    expect(merged).toHaveLength(2)
    expect(merged[1]).toMatchObject({ text: 'FULL ANSWER', status: 'complete' })
  })

  it('uses the saved copy once it is finished', () => {
    const saved = { ...answer, feedback: { rating: 1 as const } }
    expect(mergeMessages([user, saved], entryWith([{ type: 'done', message: answer }]))[1]).toBe(saved)
  })
})

describe('a finished reply', () => {
  const head = [
    { seq: 1, event: { type: 'run', runId: 'r', conversationId: 'c', userMessageId: 'u1', assistantMessageId: 'a1' } },
    { seq: 2, event: { type: 'text', delta: 'FULL ANSWER' } },
    { seq: 3, event: { type: 'done', message: answer } },
  ]
  beforeEach(() => {
    useChatRuntime.getState().reset()
    mockData.clear()
    mockInvalidate.mockClear()
    mockSave.mockClear()
    mockData.set(JSON.stringify(['conversation', 'c']), { conversation: { id: 'c' }, messages: [user, blank] })
  })

  it('is saved straight away, not when the Brain closes the stream', async () => {
    let close!: () => void
    const closed = new Promise<void>((r) => (close = r))
    mockStream.mockImplementation(async function* () { yield* head; await closed })
    await useChatRuntime.getState().send({ key: 'c', text: 'q' })
    await wait()
    const saved = mockData.get(JSON.stringify(['conversation', 'c'])) as { messages: Message[] }
    expect(saved.messages.map((m) => m.text)).toEqual(['q', 'FULL ANSWER'])
    expect(mockSave).toHaveBeenCalled()
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['conversation', 'c'] })
    close()
    await wait()
  })

  it('stays finished when the connection drops afterwards', async () => {
    mockStream.mockImplementation(async function* () { yield* head; await wait(); throw new BrainError('network', 'lost') })
    await useChatRuntime.getState().send({ key: 'c', text: 'q' })
    await wait(200)
    const entry = useChatRuntime.getState().live.c!
    expect(entry.phase).toBe('done')
    expect(entry.turn.message).toMatchObject({ text: 'FULL ANSWER', status: 'complete' })
    expect(isBusy(entry)).toBe(false)
  })
})
