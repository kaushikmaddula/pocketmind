import { BrainClient } from '../client'
import { MockTransport } from '../mock/mock-transport'
import { newTurn, reduceEvents } from '../reducer'
import type { StreamEvent } from '../transport'

async function collect(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = []
  for await (const e of stream) out.push(e)
  return out
}

function api(empty = false) {
  return new BrainClient(new MockTransport({ speed: 0, empty }))
}

describe('demo Brain', () => {
  it('answers /me and lists seeded chats', async () => {
    const b = api()
    expect((await b.me()).features).toContain('mock')
    const page = await b.conversations()
    expect(page.items.length).toBeGreaterThan(3)
    expect(page.items[0]!.updatedAt).toBeGreaterThanOrEqual(page.items[1]!.updatedAt)
  })

  it('streams a chat that creates a conversation and stores both messages', async () => {
    const b = api(true)
    const events = await collect(b.chat({ text: 'Compare iPhone 17 vs 17 Pro in a table' }))
    const types = events.map((e) => e.event.type)
    expect(types[0]).toBe('run')
    expect(types).toContain('route')
    expect(types).toContain('step')
    expect(types).toContain('citations')
    expect(types).toContain('title')
    expect(types[types.length - 1]).toBe('done')
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))

    const turn = reduceEvents(newTurn('x', 'y'), events)
    expect(turn.message.text).toContain('| iPhone 17 |')
    const { conversation, messages } = await b.conversation(turn.conversationId)
    expect(conversation.title).not.toBe('New chat')
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(messages[1]!.status).toBe('complete')
    expect(messages[1]!.text).toBe(turn.message.text)
  })

  it('resumes a run after a given sequence number', async () => {
    const b = api(true)
    const all = await collect(b.chat({ text: 'hello there' }))
    const run = all[0]!.event
    if (run.type !== 'run') throw new Error('expected run event first')
    const tail = await collect(b.runEvents(run.runId, 5))
    expect(tail[0]!.seq).toBe(6)
    expect(tail.length).toBe(all.length - 5)
  })

  it('raises approvals and device actions from the right prompts', async () => {
    const b = api(true)
    const mail = reduceEvents(newTurn('x', 'y'), await collect(b.chat({ text: 'Send an email to Ravi about the build' })))
    expect(mail.approvals[0]?.tool).toBe('gmail_send')
    const pending = await b.approvals('pending')
    expect(pending.approvals.some((a) => a.id === mail.approvals[0]!.id)).toBe(true)
    const decided = await b.decideApproval(mail.approvals[0]!.id, { decision: 'approve', edits: { subject: 'Edited' }, always: true })
    expect(decided.status).toBe('approved')
    expect(decided.editable?.subject).toBe('Edited')
    expect((await b.settings()).autoApproveTools).toContain('gmail_send')

    const remind = reduceEvents(newTurn('x', 'y'), await collect(b.chat({ text: 'Remind me to call the supplier tomorrow' })))
    expect(remind.deviceActions[0]?.kind).toBe('reminder')
    await b.deviceActionResult(remind.deviceActions[0]!.id, { status: 'done' })
    expect((await b.deviceActions('pending')).actions).toHaveLength(0)
  })

  it('regenerates by replacing the last answer', async () => {
    const b = api(true)
    const first = reduceEvents(newTurn('x', 'y'), await collect(b.chat({ text: 'hello' })))
    await collect(b.chat({ conversationId: first.conversationId, text: 'hello', regenerateMessageId: first.message.id }))
    const { messages } = await b.conversation(first.conversationId)
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(messages[1]!.id).not.toBe(first.message.id)
  })

  it('edit-and-resend drops the edited turn and what followed', async () => {
    const b = api(true)
    const t1 = reduceEvents(newTurn('x', 'y'), await collect(b.chat({ text: 'one' })))
    await collect(b.chat({ conversationId: t1.conversationId, text: 'two' }))
    const before = await b.conversation(t1.conversationId)
    const secondUser = before.messages[2]!
    await collect(b.chat({ conversationId: t1.conversationId, text: 'two, edited', editMessageId: secondUser.id }))
    const after = await b.conversation(t1.conversationId)
    expect(after.messages.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['one', 'two, edited'])
  })

  it('branches, searches, pins and deletes chats', async () => {
    const b = api()
    const { messages } = await b.conversation('c-mesh')
    const branch = await b.branchConversation('c-mesh', messages[0]!.id)
    expect(branch.branchOf).toEqual({ conversationId: 'c-mesh', messageId: messages[0]!.id })
    expect((await b.conversation(branch.id)).messages).toHaveLength(1)
    expect((await b.search('deco')).hits[0]?.conversationId).toBe('c-mesh')
    expect((await b.updateConversation('c-emi', { pinned: true })).pinned).toBe(true)
    await b.deleteConversation('c-old')
    await expect(b.conversation('c-old')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('runs background tasks with a live stream and supports cancel', async () => {
    const b = api(true)
    const task = await b.createTask({ kind: 'research', prompt: 'mesh wifi under 15k' })
    const events = await collect(b.taskEvents(task.id, 0))
    expect(events.some((e) => e.event.type === 'step')).toBe(true)
    expect((await b.task(task.id)).task.status).toBe('done')
    const t2 = new MockTransport({ speed: 1, empty: true })
    const slow = new BrainClient(t2)
    const running = await slow.createTask({ kind: 'agent', prompt: 'slow one' })
    await slow.cancelTask(running.id)
    expect((await slow.task(running.id)).task.status).toBe('cancelled')
  })

  it('validates schedules and runs them now', async () => {
    const b = api(true)
    await expect(b.createSchedule({ title: 'Bad', kind: 'prompt', cron: '30 7 *', prompt: 'x', enabled: true, notify: true })).rejects.toMatchObject({ code: 'bad_request' })
    const s = await b.createSchedule({ title: 'Morning', kind: 'briefing', cron: '30 7 * * *', prompt: 'brief me', enabled: true, notify: true })
    const run = await b.runSchedule(s.id)
    expect(run.taskId).toBeTruthy()
  })

  it('imports a v1 web backup and rejects other files', async () => {
    const b = api(true)
    expect(await b.importWebBackup({ app: 'pocketmind', conversations: [{}, {}], messages: [{}, {}, {}], memories: [{}] })).toEqual({ conversations: 2, messages: 3, memories: 1, assistants: 0 })
    await expect(b.importWebBackup({ hello: 1 })).rejects.toMatchObject({ code: 'bad_request' })
  })

  it('connects token connectors and rejects bad tokens', async () => {
    const b = api(true)
    expect((await b.connect('vercel', { token: 'short' })).status).toBe('error')
    const ok = await b.connect('vercel', { token: 'vercel_abcdefgh' })
    expect(ok.status).toBe('connected')
    await b.disconnect('vercel')
    expect((await b.connectors()).connectors.find((c) => c.id === 'vercel')?.status).toBe('not_connected')
  })
})

it('opens a whole saved note instead of its preview and clears it on deletion', async () => {
  const b = api(true)
  const text = 'Note details '.repeat(45) + '\n\nLast paragraph.'
  const saved = await b.addLibraryItem({ kind: 'note', title: 'Reading', text })
  expect(saved.summary?.length).toBeLessThan(text.length)
  expect((await b.libraryItem(saved.id)).text).toEqual(text)
  await b.deleteLibraryItem(saved.id)
  await expect(b.libraryItem(saved.id)).rejects.toMatchObject({ code: 'not_found' })
})
