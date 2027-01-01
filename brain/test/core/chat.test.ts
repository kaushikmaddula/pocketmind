import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BrainEvent, Conversation, Message, Page, UsageSummary } from '../../../shared/protocol'
import { api, apiJson, fakeOpenRouter, idle, readEvents, textOf, textReply, withCore, type FakeOpenRouter } from './helpers'

// This suite exercises storage and streaming without the remote Workers AI binding.
beforeEach(async () => {
  await withCore((core) => { core.baseModels.embed = async () => [] })
})

let fake: FakeOpenRouter | undefined
afterEach(async () => {
  await idle()
  fake?.restore()
  fake = undefined
})

const chat = (json: unknown) => api('/v1/chat', { method: 'POST', json })
const types = (events: { event: BrainEvent }[]) => events.map((e) => e.event.type)
function runEvent(events: { event: BrainEvent }[]) {
  const e = events.find((x) => x.event.type === 'run')!.event
  return e as Extract<BrainEvent, { type: 'run' }>
}
function doneMessage(events: { event: BrainEvent }[]): Message {
  return (events.find((x) => x.event.type === 'done')!.event as Extract<BrainEvent, { type: 'done' }>).message
}

describe('POST /v1/chat', () => {
  it('streams a full answer and persists the conversation', async () => {
    fake = fakeOpenRouter({ chunks: textReply('Namaste! Bengaluru is in Karnataka.', { cost: 0.0021 }) })
    const res = await chat({ text: 'Where is Bengaluru?' })
    expect(res.headers.get('Content-Type')).toContain('text/event-stream')
    const events = await readEvents(res)
    expect(types(events)[0]).toBe('run')
    expect(types(events)).toContain('route')
    expect(types(events)).toContain('title')
    expect(types(events)).toContain('usage')
    expect(types(events)).toContain('done')
    // every persisted event carries an increasing seq
    const seqs = events.map((e) => e.seq!)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
    expect(textOf(events)).toBe('Namaste! Bengaluru is in Karnataka.')
    const msg = doneMessage(events)
    expect(msg.status).toBe('complete')
    expect(msg.usage?.costUsd).toBeCloseTo(0.0021, 6)
    expect(msg.steps?.some((s) => s.kind === 'route')).toBe(true)

    // the request carried usage accounting + the stub harness system prompt
    expect(fake.requests[0]).toMatchObject({ stream: true, usage: { include: true } })
    expect(fake.requests[0]!.messages[0].role).toBe('system')
    expect(fake.requests[0]!.messages.at(-1)).toEqual({ role: 'user', content: 'Where is Bengaluru?' })

    const { conversationId } = runEvent(events)
    const got = await apiJson<{ conversation: Conversation; messages: Message[] }>(`/v1/conversations/${conversationId}`)
    expect(got.conversation.title).toBe('Where is Bengaluru?')
    expect(got.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(got.messages[1]!.text).toBe('Namaste! Bengaluru is in Karnataka.')

    const usage = await apiJson<UsageSummary>('/v1/usage')
    expect(usage.todayUsd).toBeGreaterThanOrEqual(0.0021)
    expect(usage.byFeature.find((f) => f.feature === 'chat')?.calls).toBeGreaterThanOrEqual(1)
  })

  it('keeps generating after the client disconnects, and /runs/:id/events replays the rest', async () => {
    // slow stream: ~12 chunks × 60 ms
    fake = fakeOpenRouter({ chunks: textReply('one two three four five six seven eight nine ten', { pieces: 10 }), delayMs: 60 })
    const res = await chat({ text: 'count to ten' })
    // drop the connection as soon as the first text arrives (the app got backgrounded)
    const first = await readEvents(res, (e) => e.event.type === 'text')
    expect(types(first)).not.toContain('done')
    const lastSeq = Math.max(...first.map((e) => e.seq ?? 0))
    const { runId } = runEvent(first)

    // reconnect while it is still running: replay from lastSeq, then live tail until done
    const resumed = await readEvents(await api(`/v1/runs/${runId}/events?after=${lastSeq}`))
    expect(resumed.every((e) => e.seq === undefined || e.seq > lastSeq)).toBe(true)
    expect(types(resumed)).toContain('done')
    expect(textOf([...first, ...resumed])).toBe('one two three four five six seven eight nine ten')

    // and a late reconnect after completion replays everything from the start
    await idle()
    const replay = await readEvents(await api(`/v1/runs/${runId}/events?after=0`))
    expect(textOf(replay)).toBe('one two three four five six seven eight nine ten')
    expect(doneMessage(replay).status).toBe('complete')
    const run = await apiJson<{ status: string }>(`/v1/runs/${runId}`)
    expect(run.status).toBe('done')
  })

  it('finishes the answer with nobody listening at all', async () => {
    fake = fakeOpenRouter({ chunks: textReply('Answer written while the phone slept.'), delayMs: 20 })
    const res = await chat({ text: 'background me' })
    const first = await readEvents(res, (e) => e.event.type === 'run')
    const { conversationId } = runEvent(first)
    await idle()
    const got = await apiJson<{ messages: Message[] }>(`/v1/conversations/${conversationId}`)
    expect(got.messages[1]).toMatchObject({ text: 'Answer written while the phone slept.', status: 'complete' })
  })

  it('stops a running answer via POST /runs/:id/stop', async () => {
    fake = fakeOpenRouter({ chunks: textReply('a b c d e f g h i j k l m n o p', { pieces: 16 }), delayMs: 80 })
    const res = await chat({ text: 'long one' })
    const first = await readEvents(res, (e) => e.event.type === 'text')
    const { runId } = runEvent(first)
    expect(await apiJson(`/v1/runs/${runId}/stop`, { method: 'POST' })).toEqual({ ok: true, stopped: true })
    const rest = await readEvents(await api(`/v1/runs/${runId}/events?after=0`))
    const msg = doneMessage(rest)
    expect(msg.status).toBe('stopped')
    expect(msg.text.length).toBeLessThan('a b c d e f g h i j k l m n o p'.length)
  })

  it('is idempotent on clientRequestId', async () => {
    fake = fakeOpenRouter({ chunks: textReply('only once') })
    const a = await readEvents(await chat({ text: 'hi', clientRequestId: 'req-1' }))
    const b = await readEvents(await chat({ text: 'hi', clientRequestId: 'req-1' }))
    expect(runEvent(a).runId).toBe(runEvent(b).runId)
    expect(fake.requests.length).toBe(1)
  })

  it('edit makes a new branch and regenerate replaces the answer in the branch', async () => {
    fake = fakeOpenRouter({ chunks: textReply('first answer') }, { chunks: textReply('second answer') })
    const one = await readEvents(await chat({ text: 'question v1' }))
    const { conversationId, userMessageId } = runEvent(one)
    const two = await readEvents(await chat({ conversationId, text: 'question v2', editMessageId: userMessageId }))
    expect(doneMessage(two).text).toBe('second answer')

    const branch = await apiJson<{ messages: Message[] }>(`/v1/conversations/${conversationId}`)
    expect(branch.messages.map((m) => m.text)).toEqual(['question v2', 'second answer'])
    const all = await apiJson<{ messages: Message[] }>(`/v1/conversations/${conversationId}?all=1`)
    expect(all.messages).toHaveLength(4)
    // the old branch is still reachable by its head
    const old = await apiJson<{ messages: Message[] }>(`/v1/conversations/${conversationId}?head=${doneMessage(one).id}`)
    expect(old.messages.map((m) => m.text)).toEqual(['question v1', 'first answer'])

    fake.push({ chunks: textReply('regenerated answer') })
    const three = await readEvents(await chat({ conversationId, text: '', regenerateMessageId: doneMessage(two).id }))
    expect(runEvent(three).userMessageId).toBe(runEvent(two).userMessageId)
    const after = await apiJson<{ messages: Message[] }>(`/v1/conversations/${conversationId}`)
    expect(after.messages.map((m) => m.text)).toEqual(['question v2', 'regenerated answer'])
    // the model saw only the branch: no 'question v1'
    const sent = JSON.stringify(fake.requests.at(-1)!.messages)
    expect(sent).not.toContain('question v1')
  })

  it('sends earlier turns as history and reports provider errors as error + done', async () => {
    fake = fakeOpenRouter({ chunks: textReply('I am fine') })
    const one = await readEvents(await chat({ text: 'how are you' }))
    const { conversationId } = runEvent(one)
    fake.push({ chunks: [], status: 402, errorBody: { error: { message: 'Insufficient credits', code: 402 } } })
    const two = await readEvents(await chat({ conversationId, text: 'and now?' }))
    const err = two.find((e) => e.event.type === 'error')!.event as Extract<BrainEvent, { type: 'error' }>
    expect(err.code).toBe('provider_error')
    expect(err.message).toMatch(/credits/i)
    expect(doneMessage(two).status).toBe('error')
    expect(fake.requests.at(-1)!.messages.map((m: { content: unknown }) => m.content)).toContain('I am fine')
  })

  it('retries a 503 before any token arrived', async () => {
    fake = fakeOpenRouter({ chunks: [], status: 503, errorBody: { error: { message: 'overloaded', code: 503 } } }, { chunks: textReply('after retry') })
    const events = await readEvents(await chat({ text: 'flaky' }))
    expect(doneMessage(events).text).toBe('after retry')
    expect(fake.requests.length).toBe(2)
  })
})

describe('conversations', () => {
  it('lists pinned first with cursor pagination and a project filter', async () => {
    fake = fakeOpenRouter()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      fake.push({ chunks: textReply(`answer ${i}`) })
      const ev = await readEvents(await chat({ text: `chat number ${i}`, options: { projectId: i === 4 ? 'p1' : undefined } }))
      ids.push(runEvent(ev).conversationId)
    }
    await apiJson(`/v1/conversations/${ids[0]}`, { method: 'PATCH', json: { pinned: true, title: 'Pinned one' } })
    const page1 = await apiJson<Page<Conversation>>('/v1/conversations?limit=2')
    expect(page1.items[0]!.id).toBe(ids[0])
    expect(page1.items[0]!.title).toBe('Pinned one')
    expect(page1.nextCursor).toBeTruthy()
    const seen = new Set(page1.items.map((c) => c.id))
    let cursor = page1.nextCursor
    while (cursor) {
      const p = await apiJson<Page<Conversation>>(`/v1/conversations?limit=2&cursor=${encodeURIComponent(cursor)}`)
      for (const c of p.items) {
        expect(seen.has(c.id)).toBe(false)
        seen.add(c.id)
      }
      cursor = p.nextCursor
    }
    for (const id of ids) expect(seen.has(id)).toBe(true)
    const proj = await apiJson<Page<Conversation>>('/v1/conversations?projectId=p1')
    expect(proj.items.map((c) => c.id)).toEqual([ids[4]])
    expect(proj.items[0]!.messageCount).toBe(2)
  })

  it('branches a conversation from a message and deletes', async () => {
    fake = fakeOpenRouter({ chunks: textReply('alpha answer') }, { chunks: textReply('beta answer') })
    const one = await readEvents(await chat({ text: 'alpha' }))
    const { conversationId } = runEvent(one)
    await readEvents(await chat({ conversationId, text: 'beta' }))
    const branched = await apiJson<Conversation>(`/v1/conversations/${conversationId}/branch`, {
      method: 'POST',
      json: { fromMessageId: doneMessage(one).id },
    })
    expect(branched.branchOf).toEqual({ conversationId, messageId: doneMessage(one).id })
    const got = await apiJson<{ messages: Message[] }>(`/v1/conversations/${branched.id}`)
    expect(got.messages.map((m) => m.text)).toEqual(['alpha', 'alpha answer'])
    expect(await apiJson(`/v1/conversations/${conversationId}`, { method: 'DELETE' })).toEqual({ ok: true })
    expect((await api(`/v1/conversations/${conversationId}`)).status).toBe(404)
  })

  it('finds messages with FTS keyword search', async () => {
    fake = fakeOpenRouter({ chunks: textReply('The Kia Seltos on-road price in Hyderabad is about ₹14 lakh.') })
    await readEvents(await chat({ text: 'Seltos price?' }))
    const { hits } = await apiJson<{ hits: { snippet: string; score: number; title: string }[] }>('/v1/search?q=hyderabad%20selt')
    expect(hits.length).toBeGreaterThanOrEqual(1)
    expect(hits[0]!.snippet).toMatch(/Hyderabad/)
    expect(hits[0]!.score).toBeGreaterThan(0)
    expect((await apiJson<{ hits: unknown[] }>('/v1/search?q=zzzznothing')).hits).toEqual([])
    expect((await apiJson<{ hits: unknown[] }>('/v1/search?q=%22%29%28*')).hits).toEqual([])
  })

  it('stores feedback on a message', async () => {
    fake = fakeOpenRouter({ chunks: textReply('meh') })
    const ev = await readEvents(await chat({ text: 'rate me' }))
    const msg = doneMessage(ev)
    expect(await apiJson(`/v1/messages/${msg.id}/feedback`, { method: 'POST', json: { rating: -1, reason: 'too generic' } })).toEqual({ ok: true })
    const got = await apiJson<{ messages: Message[] }>(`/v1/conversations/${msg.conversationId}`)
    expect(got.messages[1]!.feedback).toEqual({ rating: -1, reason: 'too generic' })
    expect((await api(`/v1/messages/${msg.id}/feedback`, { method: 'POST', json: { rating: 5 } })).status).toBe(400)
  })
})

describe('replies that hit the length limit', () => {
  it('marks an answer that is still cut off after continuing', async () => {
    const chunks = textReply('Half of it')
    for (const c of chunks) for (const ch of (c.choices as { finish_reason?: string }[])) if (ch.finish_reason) ch.finish_reason = 'length'
    fake = fakeOpenRouter({ chunks }, { chunks })
    const events = await readEvents(await chat({ text: 'Explain it all', options: { webSearch: 'off' } }))
    const msg = doneMessage(events)
    expect(msg.status).toBe('complete')
    expect(msg.text).toMatch(/^Half of it.*length limit/s)
    expect(textOf(events)).toBe(msg.text)
  })

  it('keeps partial text in the saved copy after Stop', async () => {
    fake = fakeOpenRouter({ chunks: textReply('a b c d e f g h i j k l m n o p', { pieces: 16 }), delayMs: 60 })
    const first = await readEvents(await chat({ text: 'long one please' }), (e) => e.event.type === 'text')
    const { runId, conversationId } = runEvent(first)
    await apiJson(`/v1/runs/${runId}/stop`, { method: 'POST' })
    await idle()
    const got = await apiJson<{ messages: Message[] }>(`/v1/conversations/${conversationId}`)
    expect(got.messages.at(-1)!.status).toBe('stopped')
    expect(got.messages.at(-1)!.text).toMatch(/^a/)
  })
})
