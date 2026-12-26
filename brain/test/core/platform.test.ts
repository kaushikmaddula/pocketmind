import { GENERATION_MODEL } from '../../src/core/generation'
import { makePdf } from '../pdf'
import { runDurableObjectAlarm } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Approval, BrainEvent, BrainSettings, DeviceAction, Message } from '../../../shared/protocol'
import type { BrainModule } from '../../src/contracts'
import { appendMessage, createConversation, getMessage, listMessages, searchMessages } from '../../src/core/api'
import { recoverInterruptedRuns } from '../../src/core/chat'
import { api, apiJson, brainStub, fakeOpenRouter, idle, readEvents, textReply, withCore, type FakeOpenRouter } from './helpers'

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

async function waitFor<T>(fn: () => Promise<T | undefined> | T | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v !== undefined) return v
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('settings', () => {
  it('has complete defaults', async () => {
    const s = await apiJson<BrainSettings>('/v1/settings')
    expect(s).toMatchObject({
      timezone: 'Asia/Kolkata',
      locale: 'en-IN',
      currency: 'INR',
      budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 1.5 },
      briefing: { enabled: false, time: '07:30' },
      autoApproveTools: [],
    })
    for (const k of ['chat', 'quick', 'coding', 'research', 'writing', 'analysis', 'vision', 'image', 'math', 'planning']) {
      expect(s.routing[k as keyof BrainSettings['routing']]).toMatch(/^[a-z0-9-]+\/[a-z0-9.:-]+$/)
    }
    expect(s).toMatchObject({ helperModel: GENERATION_MODEL, criticModel: GENERATION_MODEL, webSearchDefault: 'on' })
  })

  it('patches nested fields and validates input', async () => {
    const s = await apiJson<BrainSettings>('/v1/settings', { method: 'PATCH', json: { ownerName: 'Kaushik', routing: { quick: 'x/y' }, budget: { dailyUsd: 2 } } })
    expect(s.ownerName).toBe('Kaushik')
    expect(s.routing.quick).toBe(GENERATION_MODEL)
    expect(s.routing.chat).toBe(GENERATION_MODEL)
    expect(s.budget).toEqual({ dailyUsd: 2, monthlyUsd: 60, perTaskUsd: 1.5 })
    expect((await api('/v1/settings', { method: 'PATCH', json: { timezone: 'Mars/Base' } })).status).toBe(400)
    expect((await api('/v1/settings', { method: 'PATCH', json: { briefing: { time: '7:30pm' } } })).status).toBe(400)
    expect((await api('/v1/settings', { method: 'PATCH', json: { budget: { dailyUsd: -1 } } })).status).toBe(400)
    const me = await apiJson<{ name: string }>('/v1/me')
    expect(me.name).toBe('Kaushik')
    await apiJson('/v1/settings', { method: 'PATCH', json: { routing: { quick: 'anthropic/claude-haiku-5.5' }, budget: { dailyUsd: 5 } } })
  })
})

describe('storage', () => {
  it('stores files bigger than a SQLite value in chunks and serves them back', async () => {
    const size = 2_500_000
    const bytes = new Uint8Array(size)
    for (let i = 0; i < size; i++) bytes[i] = (i * 31) % 251
    // PNG signature + IHDR 640x480 so the size sniffing runs
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 128, 0, 0, 1, 224])
    const up = await apiJson<{ id: string; kind: string; size: number; width: number; height: number; url: string }>('/v1/attachments', {
      method: 'POST',
      body: bytes,
      headers: { 'Content-Type': 'image/png', 'X-Filename': encodeURIComponent('photo of bill.png') },
    })
    expect(up).toMatchObject({ kind: 'image', size, width: 640, height: 480, url: `/v1/attachments/${up.id}` })
    const res = await api(up.url)
    expect(res.headers.get('Content-Type')).toBe('image/png')
    const back = new Uint8Array(await res.arrayBuffer())
    expect(back.length).toBe(size)
    expect(back[size - 1]).toBe(bytes[size - 1]!)
    expect(back[1_500_000]).toBe(bytes[1_500_000]!)
    const chunks = await withCore((core) => core.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM file_chunks WHERE file_id = ?', up.id)!.n)
    expect(chunks).toBe(3)
  })

  it('rejects uploads over 20 MB and empty uploads', async () => {
    expect((await api('/v1/attachments', { method: 'POST', body: new Uint8Array(0), headers: { 'Content-Type': 'text/plain' } })).status).toBe(400)
    expect((await api('/v1/attachments', { method: 'POST', body: new Uint8Array(20 * 1024 * 1024 + 1), headers: { 'Content-Type': 'text/plain' } })).status).toBe(413)
  })

  it('sends images as images and inlines locally extracted PDF and CSV text', async () => {
    const img = await apiJson<{ id: string }>('/v1/attachments', { method: 'POST', body: new Uint8Array([1, 2, 3]), headers: { 'Content-Type': 'image/jpeg' } })
    const pdf = await apiJson<{ id: string }>('/v1/attachments', { method: 'POST', body: makePdf(['Payment received in full']), headers: { 'Content-Type': 'application/pdf', 'X-Filename': 'bill.pdf' } })
    const txt = await apiJson<{ id: string }>('/v1/attachments', { method: 'POST', body: new TextEncoder().encode('a,b\n1,2'), headers: { 'Content-Type': 'text/csv', 'X-Filename': 'data.csv' } })
    fake = fakeOpenRouter({ chunks: textReply('got them') })
    await readEvents(await api('/v1/chat', { method: 'POST', json: { text: 'look', attachmentIds: [img.id, pdf.id, txt.id] } }))
    const content = fake.requests[0]!.messages.at(-1).content as { type: string; [k: string]: any }[]
    expect(content[0]).toEqual({ type: 'text', text: 'look' })
    expect(content[1]!.image_url.url).toBe('data:image/jpeg;base64,AQID')
    expect(content[2]).toEqual({ type: 'text', text: expect.stringContaining('Payment received in full') })
    expect(content[3]!.text).toContain('a,b\n1,2')
  })

  it('kv namespaces are separate and migrations run once', async () => {
    await withCore((core) => {
      core.kv('a').put('k', { v: 1 })
      core.kv('b').put('k', 2)
      expect(core.kv('a').get('k')).toEqual({ v: 1 })
      expect(core.kv('b').get('k')).toBe(2)
      core.kv('a').delete('k')
      expect(core.kv('a').get('k')).toBeUndefined()
      const before = core.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM _migrations')!.n
      core.migrate()
      expect(core.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM _migrations')!.n).toBe(before)
    })
  })
})

describe('timers', () => {
  it('multiplexes module timers over the DO alarm', async () => {
    const fired: string[] = []
    const mod: BrainModule = { name: 'agents', migrations: [], routes: [], onTimer: async (key) => void fired.push(key) }
    await withCore(async (core) => {
      core.timers.set('agents:schedule:1', Date.now() - 1)
      core.timers.set('agents:schedule:2', Date.now() + 60_000)
      expect(core.timers.list('agents:').map((t) => t.key)).toEqual(['agents:schedule:1', 'agents:schedule:2'])
      expect(await core.state.storage.getAlarm()).not.toBeNull()
      expect(await core.timers.fire([mod], core.routeContext(), async () => {})).toBe(1)
      expect(fired).toEqual(['schedule:1'])
      expect(core.timers.list('agents:').map((t) => t.key)).toEqual(['agents:schedule:2'])
      core.timers.clear('agents:schedule:2')
      const [cleanup] = core.timers.list('core:diagnostic-prune')
      expect(await core.state.storage.getAlarm()).toBe(cleanup!.at)
      expect(core.timers.list('agents:')).toEqual([])
    })
  })

  it('retries a failing timer with backoff', async () => {
    const mod: BrainModule = {
      name: 'agents',
      migrations: [],
      routes: [],
      onTimer: async () => {
        throw new Error('boom')
      },
    }
    await withCore(async (core) => {
      core.timers.set('agents:flaky', Date.now() - 1)
      await core.timers.fire([mod], core.routeContext(), async () => {})
      const [t] = core.timers.list('agents:flaky')
      expect(t!.at).toBeGreaterThan(Date.now() + 20_000)
      core.timers.clear('agents:flaky')
    })
  })

  it('the real alarm handler runs', async () => {
    await withCore((core) => core.timers.set('core:diagnostic-prune', Date.now() - 1))
    expect(await runDurableObjectAlarm(brainStub())).toBe(true)
    expect(await withCore((core) => core.timers.list('core:').map(t => t.key))).toEqual(['core:diagnostic-prune'])
  })
})

describe('approvals + device actions over HTTP', () => {
  it('a pending approval survives without a client and resolves via POST /v1/approvals/:id', async () => {
    const outcome = withCore(async (core) => {
      const ctx = core.createRun({})
      return ctx.requestApproval({ tool: 'vercel_redeploy', title: 'Redeploy pocketmind', preview: 'Redeploy **pocketmind** production', risk: 'act' })
    })
    const pending = await waitFor(async () => (await apiJson<{ approvals: Approval[] }>('/v1/approvals?status=pending')).approvals[0])
    expect(pending).toMatchObject({ tool: 'vercel_redeploy', status: 'pending', risk: 'act' })
    const decided = await apiJson<Approval>(`/v1/approvals/${pending.id}`, { method: 'POST', json: { decision: 'approve', always: true } })
    expect(decided.status).toBe('approved')
    expect((await outcome).approved).toBe(true)
    const s = await apiJson<BrainSettings>('/v1/settings')
    expect(s.autoApproveTools).toContain('vercel_redeploy')
    // deciding twice is refused
    expect((await api(`/v1/approvals/${pending.id}`, { method: 'POST', json: { decision: 'reject' } })).status).toBe(400)
    await apiJson('/v1/settings', { method: 'PATCH', json: { autoApproveTools: [] } })
  })

  it('device actions wait for the phone to report back', async () => {
    const result = withCore(async (core) => {
      const ctx = core.createRun({})
      return ctx.requestDeviceAction('reminder', 'Remind me to pay rent', { title: 'Pay rent', dueAt: 1_800_000_000_000 })
    })
    const action = await waitFor(async () => (await apiJson<{ actions: DeviceAction[] }>('/v1/device-actions?status=pending')).actions[0])
    expect(action).toMatchObject({ kind: 'reminder', params: { title: 'Pay rent' } })
    expect(await apiJson(`/v1/device-actions/${action.id}/result`, { method: 'POST', json: { status: 'done', detail: 'added' } })).toEqual({ ok: true })
    expect(await result).toEqual({ status: 'done', detail: 'added' })
    expect((await apiJson<{ actions: DeviceAction[] }>('/v1/device-actions?status=pending')).actions).toEqual([])
  })

  it('registers Expo push tokens', async () => {
    expect((await api('/v1/devices', { method: 'POST', json: { pushToken: 'ExponentPushToken[abcdefghijklmnop]', platform: 'ios', name: 'iPhone' } })).status).toBe(200)
    expect((await api('/v1/devices', { method: 'POST', json: { pushToken: 'nope', platform: 'ios' } })).status).toBe(400)
  })
})

describe('compaction', () => {
  it('summarizes older turns once the branch is long and keeps the summary on the conversation', async () => {
    const convId = await withCore((core) => {
      const conv = createConversation(core.db, { title: 'long chat' })
      for (let i = 0; i < 12; i++) {
        appendMessage(core.db, { conversationId: conv.id, role: i % 2 ? 'assistant' : 'user', text: `turn ${i} ${'x'.repeat(24_000)}`, status: 'complete', parentId: core.db.one<{ h: string }>('SELECT head_message_id AS h FROM conversations WHERE id = ?', conv.id)?.h ?? undefined })
      }
      return conv.id
    })
    fake = fakeOpenRouter({ chunks: textReply('short answer') })
    const events = await readEvents(await api('/v1/chat', { method: 'POST', json: { conversationId: convId, text: 'and now?' } }))
    const think = events.find((e) => e.event.type === 'step' && e.event.step.kind === 'think' && e.event.step.status === 'done')
    expect(think).toBeTruthy()
    const sent = fake.requests[0]!.messages as { role: string; content: string }[]
    expect(sent.some((m) => m.role === 'system' && m.content.startsWith('Summary of the earlier part'))).toBe(true)
    // only the recent window is sent as turns, starting on a user turn
    const turns = sent.filter((m) => m.role !== 'system')
    expect(turns.length).toBe(7)
    expect(turns[0]!.role).toBe('user')
    const saved = await withCore((core) => core.db.one<{ summary: string; summary_upto: string }>('SELECT summary, summary_upto FROM conversations WHERE id = ?', convId)!)
    expect(saved.summary).toContain('turn 0')
    expect(saved.summary_upto).toBeTruthy()
  })
})

describe('restart recovery', () => {
  it('closes runs cut off by a restart and keeps the partial answer', async () => {
    const ids = await withCore((core) => {
      const conv = createConversation(core.db, { title: 'cut' })
      const u = appendMessage(core.db, { conversationId: conv.id, role: 'user', text: 'q', status: 'complete' })
      const a = appendMessage(core.db, { conversationId: conv.id, role: 'assistant', text: '', status: 'streaming', parentId: u.id })
      core.db.run(
        "INSERT INTO runs (id, kind, status, conversation_id, user_message_id, assistant_message_id, created_at, updated_at) VALUES ('orphan1', 'chat', 'running', ?, ?, ?, 0, 0)",
        conv.id,
        u.id,
        a.id,
      )
      core.db.run(`INSERT INTO run_events (run_id, seq, data) VALUES ('orphan1', 1, ?), ('orphan1', 2, ?)`, JSON.stringify({ type: 'text', delta: 'Half an ' }), JSON.stringify({ type: 'text', delta: 'answer' }))
      core.db.run("INSERT INTO approvals (id, run_id, tool, title, preview, risk, status, created_at) VALUES ('ap1', 'orphan1', 't', 't', 'p', 'act', 'pending', 0)")
      expect(recoverInterruptedRuns(core)).toBe(1)
      return { a: a.id }
    })
    const replay = await readEvents(await api('/v1/runs/orphan1/events?after=2'))
    expect(replay.map((e) => e.event.type)).toEqual(['error', 'done'])
    const msg = (replay[1]!.event as Extract<BrainEvent, { type: 'done' }>).message as Message
    expect(msg).toMatchObject({ text: 'Half an answer', status: 'error' })
    expect((await apiJson<{ status: string }>('/v1/runs/orphan1')).status).toBe('error')
    expect((await apiJson<Approval>('/v1/approvals/ap1')).status).toBe('expired')
    await withCore((core) => expect(getMessage(core.db, ids.a)!.status).toBe('error'))
  })
})

describe('import', () => {
  it('imports a v1 web backup (conversations, messages, files) idempotently', async () => {
    const backup = {
      app: 'pocketmind',
      version: 1,
      exportedAt: '2026-10-10T00:00:00Z',
      settings: {},
      conversations: [
        { id: 'c-old', title: 'Rakhi gift ideas', modelKey: 'openrouter:openai/gpt-6-luna', memoryEnabled: true, pinned: true, createdAt: 1_700_000_000_000, updatedAt: 1_700_000_100_000, systemPrompt: 'Be brief' },
        { id: 'c-bad' },
      ],
      messages: [
        { id: 'm1', conversationId: 'c-old', role: 'user', content: 'Gift ideas for my sister in Vizag?', status: 'done', createdAt: 1_700_000_000_000, attachments: [{ id: 'a1', kind: 'image', name: 'p.png', mimeType: 'image/png', size: 3, blob: 'data:image/png;base64,AQID' }] },
        { id: 'm2', conversationId: 'c-old', role: 'assistant', content: 'A silver rakhi from a Vizag jeweller…', modelKey: 'openrouter:openai/gpt-6-luna', status: 'done', usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.001 }, createdAt: 1_700_000_050_000 },
        { id: 'm3', conversationId: 'c-old', role: 'user', content: 'Cheaper?', status: 'done', createdAt: 1_700_000_090_000 },
        { id: 'm4', conversationId: 'c-old', role: 'assistant', content: '', status: 'streaming', createdAt: 1_700_000_095_000 },
      ],
      memories: [{ id: 'mem1', text: 'Sister lives in Vizag', source: 'auto', createdAt: 1, updatedAt: 1 }],
    }
    const res = await apiJson<{ conversations: number; messages: number }>('/v1/import/web-backup', { method: 'POST', json: backup })
    expect(res).toMatchObject({ conversations: 1, messages: 4 })
    const got = await apiJson<{ conversation: { title: string; pinned: boolean; instructions: string; model: string }; messages: Message[] }>('/v1/conversations/c-old')
    expect(got.conversation).toMatchObject({ title: 'Rakhi gift ideas', pinned: true, instructions: 'Be brief', model: GENERATION_MODEL })
    expect(got.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4'])
    expect(got.messages[0]!.attachments![0]).toMatchObject({ kind: 'image', mime: 'image/png', size: 3 })
    expect(got.messages[1]).toMatchObject({ model: 'openai/gpt-6-luna', status: 'complete', usage: { costUsd: 0.001 } })
    expect(got.messages[3]!.status).toBe('stopped')
    const file = await api(got.messages[0]!.attachments![0]!.url)
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    await withCore((core) => {
      expect(searchMessages(core.db, 'vizag jeweller')[0]!.messageId).toBe('m2')
      expect(listMessages(core.db, 'c-old').length).toBe(4)
    })
    const again = await apiJson<{ conversations: number; messages: number }>('/v1/import/web-backup', { method: 'POST', json: backup })
    expect(again).toMatchObject({ conversations: 0, messages: 0 })
    expect((await api('/v1/import/web-backup', { method: 'POST', json: { app: 'other' } })).status).toBe(400)
  })
})
