import type { Message, Step } from '@shared/protocol'
import { applyEvent, applyStreamEvent, newTurn, reduceEvents, stepTree, traceSummary } from '../reducer'
import type { StreamEvent } from '../transport'

const T0 = 1_700_000_000_000

function events(list: StreamEvent['event'][]): StreamEvent[] {
  return list.map((event, i) => ({ seq: i + 1, event }))
}

describe('event reducer', () => {
  it('builds a full answer from a stream', () => {
    const step: Step = { id: 's1', kind: 'tool', title: 'Searching', status: 'running', startedAt: T0 }
    const turn = reduceEvents(
      newTurn('local', 'tmp', T0),
      events([
        { type: 'run', runId: 'r1', conversationId: 'c1', userMessageId: 'u1', assistantMessageId: 'a1' },
        { type: 'route', model: 'openai/gpt-5.2', effort: 'balanced', reason: 'research' },
        { type: 'step', step },
        { type: 'reasoning', delta: 'Let me ' },
        { type: 'reasoning', delta: 'think.' },
        { type: 'text', delta: 'Hello' },
        { type: 'text', delta: ' world' },
        { type: 'step', step: { ...step, status: 'done', endedAt: T0 + 2000 } },
        { type: 'citations', citations: [{ url: 'https://a.com' }, { url: 'https://b.com' }] },
        { type: 'citations', citations: [{ url: 'https://a.com' }, { url: 'https://c.com' }] },
        { type: 'artifact', artifact: { id: 'art', kind: 'html', title: 'Page', content: 'v1', createdAt: T0, version: 1 } },
        { type: 'artifact', artifact: { id: 'art', kind: 'html', title: 'Page', content: 'v2', createdAt: T0, version: 2 } },
        { type: 'artifact', artifact: { id: 'art', kind: 'html', title: 'Page', content: 'stale', createdAt: T0, version: 1 } },
        { type: 'image', image: { id: 'img', kind: 'image', name: 'x.png', mime: 'image/png', size: 1, url: '/v1/attachments/img' } },
        { type: 'memory', note: 'Remembered you like tea', added: 1, updated: 0, removed: 0 },
        { type: 'title', conversationId: 'c1', title: 'Greeting' },
        { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 } },
        { type: 'ping' },
      ]),
    )
    expect(turn.runId).toBe('r1')
    expect(turn.conversationId).toBe('c1')
    expect(turn.message.id).toBe('a1')
    expect(turn.message.model).toBe('openai/gpt-5.2')
    expect(turn.message.text).toBe('Hello world')
    expect(turn.message.reasoning).toBe('Let me think.')
    expect(turn.message.steps).toEqual([{ ...step, status: 'done', endedAt: T0 + 2000 }])
    expect(turn.message.citations?.map((c) => c.url)).toEqual(['https://a.com', 'https://b.com', 'https://c.com'])
    expect(turn.message.artifacts).toHaveLength(1)
    expect(turn.message.artifacts?.[0]?.content).toBe('v2')
    expect(turn.message.images).toHaveLength(1)
    expect(turn.message.memoryNote).toBe('Remembered you like tea')
    expect(turn.title).toBe('Greeting')
    expect(turn.message.usage?.costUsd).toBe(0.001)
    expect(turn.seq).toBe(18)
    expect(turn.finished).toBe(false)
  })

  it('replace swaps the whole answer (verification rewrite)', () => {
    let t = applyEvent(newTurn('c', 'a', T0), { type: 'text', delta: 'Draft answer' })
    t = applyEvent(t, { type: 'replace', text: 'Checked answer' })
    expect(t.message.text).toBe('Checked answer')
  })

  it('done uses the canonical message but keeps fields it omits', () => {
    let t = applyEvent(newTurn('c', 'a', T0), { type: 'citations', citations: [{ url: 'https://x.com' }] })
    t = applyEvent(t, { type: 'text', delta: 'partial' })
    const final: Message = { id: 'a', conversationId: 'c', role: 'assistant', text: 'final', status: 'complete', createdAt: T0 }
    t = applyEvent(t, { type: 'done', message: final })
    expect(t.finished).toBe(true)
    expect(t.message.text).toBe('final')
    expect(t.message.status).toBe('complete')
    expect(t.message.citations).toEqual([{ url: 'https://x.com' }])
  })

  it('error marks the message, cancelled becomes stopped', () => {
    const err = applyEvent(newTurn('c', 'a', T0), { type: 'error', code: 'provider_error', message: 'boom', retryable: true })
    expect(err.finished).toBe(true)
    expect(err.message.status).toBe('error')
    expect(err.error).toEqual({ code: 'provider_error', message: 'boom', retryable: true })
    const stopped = applyEvent(newTurn('c', 'a', T0), { type: 'error', code: 'cancelled', message: 'Stopped', retryable: false })
    expect(stopped.message.status).toBe('stopped')
  })

  it('skips replayed events after a resume', () => {
    let t = newTurn('c', 'a', T0)
    t = applyStreamEvent(t, { seq: 1, event: { type: 'text', delta: 'A' } })
    t = applyStreamEvent(t, { seq: 2, event: { type: 'text', delta: 'B' } })
    // resume with ?after=1 replays seq 2 again before new events
    t = applyStreamEvent(t, { seq: 2, event: { type: 'text', delta: 'B' } })
    t = applyStreamEvent(t, { seq: 3, event: { type: 'text', delta: 'C' } })
    expect(t.message.text).toBe('ABC')
    expect(t.seq).toBe(3)
  })

  it('upserts approvals and device actions by id', () => {
    const approval = { id: 'ap', tool: 'gmail_send', title: 'Send', preview: 'x', risk: 'act' as const, status: 'pending' as const, createdAt: T0 }
    let t = applyEvent(newTurn('c', 'a', T0), { type: 'approval', approval })
    t = applyEvent(t, { type: 'approval', approval: { ...approval, status: 'approved' } })
    expect(t.approvals).toEqual([{ ...approval, status: 'approved' }])
    t = applyEvent(t, { type: 'device_action', action: { id: 'd', kind: 'copy', title: 'Copy', params: { text: 'x' }, status: 'pending', createdAt: T0 } })
    expect(t.deviceActions).toHaveLength(1)
  })
})

describe('step tree + summary', () => {
  const steps: Step[] = [
    { id: 'r', kind: 'route', title: 'Research', status: 'done', startedAt: T0, endedAt: T0 + 100 },
    { id: 'ag', kind: 'agent', title: 'Researcher', status: 'done', startedAt: T0 + 100, endedAt: T0 + 9000 },
    { id: 't1', kind: 'tool', title: 'Search', status: 'done', parentId: 'ag', startedAt: T0 + 200, endedAt: T0 + 1000 },
    { id: 't2', kind: 'tool', title: 'Read', status: 'done', parentId: 'ag', startedAt: T0 + 1000, endedAt: T0 + 3000 },
    { id: 'ck', kind: 'check', title: 'Checked', status: 'done', startedAt: T0 + 9000, endedAt: T0 + 14000 },
    { id: 'orphan', kind: 'tool', title: 'Orphan', status: 'done', parentId: 'missing', startedAt: T0, endedAt: T0 },
  ]

  it('nests children under their parent and keeps orphans at the top', () => {
    const tree = stepTree(steps)
    expect(tree.map((n) => n.step.id)).toEqual(['r', 'ag', 'ck', 'orphan'])
    expect(tree[1]!.children.map((n) => n.step.id)).toEqual(['t1', 't2'])
  })

  it('summarises a finished trace', () => {
    expect(traceSummary(steps)).toBe('3 tools · 1 agent · checked · 14s')
    expect(traceSummary([])).toBe('')
  })
})
