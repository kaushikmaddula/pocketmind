import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => {
  const real = await vi.importActual<typeof import('../../src/core/api')>('../../src/core/api')
  const fake = await import('./core-fake')
  return { ...real, ...fake.api }
})

import type { ChatMessage, LoopResult, Route, TurnInput, TurnPlan } from '../../src/contracts'
import { harness } from '../../src/harness'
import { v1Memories } from '../../src/harness/import'
import { listMemories } from '../../src/harness/memory/store'
import { getInterview, getProfile, putProfile } from '../../src/harness/state'
import { buildSystemMessages } from '../../src/harness/prompt'
import { buildCriticInput, evidenceFrom, ownerContext, parseCritic, pickCritic, verifyDraft } from '../../src/harness/verify'
import { store } from './core-fake'
import { fakeRouteContext, fakeRunContext, msg, NOW, type TestRouteContext } from './fakes'

function route(method: Route['method'], path: string): Route {
  const r = harness.routes.find((x) => x.method === method && x.path === path)
  if (!r) throw new Error(`no route ${method} ${path}`)
  return r
}

async function call(ctx: TestRouteContext, method: Route['method'], path: string, opts: { body?: unknown; params?: Record<string, string>; query?: string } = {}) {
  const req = new Request(`https://brain.test${path.replace(/:id/, opts.params?.id ?? '')}${opts.query ?? ''}`, {
    method,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body), headers: { 'Content-Type': 'application/json' } } : {}),
  })
  const res = await route(method, path).handler(req, opts.params ?? {}, ctx)
  return { status: res.status, body: (await res.json()) as Record<string, unknown> & { memories?: Record<string, unknown>[] } }
}

describe('memory routes', () => {
  it('CRUD + search + clear', async () => {
    const ctx = fakeRouteContext()
    const created = await call(ctx, 'POST', '/v1/memories', { body: { text: 'Always give prices in rupees' } })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ text: 'Always give prices in rupees', kind: 'instruction' })
    const dup = await call(ctx, 'POST', '/v1/memories', { body: { text: 'always give prices in rupees.' } })
    expect(dup.status).toBe(200)
    expect(dup.body.id).toBe(created.body.id)
    await call(ctx, 'POST', '/v1/memories', { body: { text: 'Sister Priya is getting married in December', kind: 'person', pinned: true } })

    const all = await call(ctx, 'GET', '/v1/memories')
    expect(all.body.memories?.map((m) => m.text)).toEqual(['Sister Priya is getting married in December', 'Always give prices in rupees'])
    const search = await call(ctx, 'GET', '/v1/memories', { query: '?q=wedding gift for my sister' })
    expect(search.body.memories?.[0]?.text).toContain('Sister Priya')
    expect(typeof search.body.memories?.[0]?.score).toBe('number')
    const byKind = await call(ctx, 'GET', '/v1/memories', { query: '?kind=person' })
    expect(byKind.body.memories).toHaveLength(1)

    const id = String(created.body.id)
    const patched = await call(ctx, 'PATCH', '/v1/memories/:id', { params: { id }, body: { text: 'Always give prices in ₹ first', pinned: true } })
    expect(patched.body).toMatchObject({ text: 'Always give prices in ₹ first', pinned: true })
    expect((await call(ctx, 'PATCH', '/v1/memories/:id', { params: { id }, body: { kind: 'nope' } })).status).toBe(400)
    expect((await call(ctx, 'DELETE', '/v1/memories/:id', { params: { id } })).body).toEqual({ ok: true })
    expect((await call(ctx, 'DELETE', '/v1/memories/:id', { params: { id } })).status).toBe(404)
    expect((await call(ctx, 'DELETE', '/v1/memories')).body).toEqual({ ok: true, removed: 1 })
  })

  it('rejects secrets, bad bodies and unknown kinds with the protocol error shape', async () => {
    const ctx = fakeRouteContext()
    const secret = await call(ctx, 'POST', '/v1/memories', { body: { text: 'my UPI PIN is 1234' } })
    expect(secret.status).toBe(400)
    expect(secret.body.error).toMatchObject({ code: 'bad_request' })
    expect((await call(ctx, 'POST', '/v1/memories', { body: { text: 'x y', kind: 'mood' } })).status).toBe(400)
    const req = new Request('https://brain.test/v1/memories', { method: 'POST', body: 'not json' })
    expect((await route('POST', '/v1/memories').handler(req, {}, ctx)).status).toBe(400)
  })

  it('arms the curator and style timers on first use', async () => {
    const ctx = fakeRouteContext()
    await call(ctx, 'GET', '/v1/memories')
    expect([...ctx.timerMap.keys()].sort()).toEqual(['harness:curate', 'harness:style-refresh'])
  })

  it('remember / recall_memory / forget_memory tools work against the same store', async () => {
    const ctx = fakeRunContext()
    const tools = Object.fromEntries(ctx.tools().map((t) => [t.name, t]))
    const saved = await tools.remember!.run({ text: 'Prefers window seats on trains', kind: 'preference' }, ctx)
    expect(saved.content).toMatch(/^Saved: Prefers window seats on trains/)
    const found = await tools.recall_memory!.run({ query: 'train seats preference' }, ctx)
    expect(found.content).toContain('window seats')
    const forgot = await tools.forget_memory!.run({ query: 'prefers window seats on trains' }, ctx)
    expect(forgot.content).toContain('Forgot: Prefers window seats')
    expect(listMemories(ctx.db)).toHaveLength(0)
    const secret = await tools.remember!.run({ text: 'password: hunter2' }, ctx)
    expect(secret.isError).toBe(true)
  })

  it('memory tools are hidden in incognito', () => {
    const ctx = fakeRunContext({ incognito: true })
    for (const t of harness.tools!(ctx)) expect(t.available?.(ctx)).toBe(false)
  })
})

describe('profile + interview + style routes', () => {
  beforeEach(() => store.reset())

  it('GET/PUT profile', async () => {
    const ctx = fakeRouteContext()
    expect((await call(ctx, 'GET', '/v1/profile')).body).toEqual({ markdown: '', updatedAt: 0, interviewDone: false })
    const put = await call(ctx, 'PUT', '/v1/profile', { body: { markdown: '## Work\n- Builds apps' } })
    expect(put.body).toMatchObject({ markdown: '## Work\n- Builds apps', interviewDone: false })
    expect((await call(ctx, 'PUT', '/v1/profile', { body: { markdown: 5 } })).status).toBe(400)
  })

  it('POST interview creates a conversation with the first question, then resumes it', async () => {
    const ctx = fakeRouteContext()
    const first = await call(ctx, 'POST', '/v1/profile/interview')
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({ created: true })
    const cid = String(first.body.conversationId)
    expect(store.conversations.get(cid)?.title).toBe('About me')
    const opener = [...store.messages.values()].find((m) => m.conversationId === cid)
    expect(opener).toMatchObject({ role: 'assistant', status: 'complete' })
    expect(opener?.text).toContain('what do you do for work')
    expect(getInterview(ctx)?.conversationId).toBe(cid)

    const again = await call(ctx, 'POST', '/v1/profile/interview')
    expect(again.body).toEqual({ conversationId: cid, created: false })

    // finished interview → a new one fills gaps, using the helper's question
    putProfile(ctx, { markdown: '## Work\n- Builds apps', updatedAt: 1, interviewDone: true })
    ctx.models.textReplies.interview = 'Which of your apps has a launch date, and when is it?'
    const next = await call(ctx, 'POST', '/v1/profile/interview')
    expect(next.body).toMatchObject({ created: true, question: 'Which of your apps has a launch date, and when is it?' })
    expect(getProfile(ctx).interviewDone).toBe(false)
  })

  it('GET/PUT style', async () => {
    const ctx = fakeRouteContext()
    const put = await call(ctx, 'PUT', '/v1/style', { body: { rules: ['No closing summaries', ''], examples: [{ good: 'Buy the Air.' }] } })
    expect(put.body).toMatchObject({ rules: ['No closing summaries'], examples: [{ good: 'Buy the Air.' }] })
    expect((await call(ctx, 'GET', '/v1/style')).body.rules).toEqual(['No closing summaries'])
    expect((await call(ctx, 'PUT', '/v1/style', { body: { rules: 'nope' } })).status).toBe(400)
  })
})

describe('v1 import', () => {
  it('reads both backup formats', () => {
    expect(v1Memories({ app: 'pocketmind', memories: [{ id: '1', text: 'Lives in Pune', createdAt: 5 }] })).toEqual([{ text: 'Lives in Pune', createdAt: 5 }])
    expect(v1Memories({ app: 'pocketmind', tables: { memories: [{ id: '1', text: 'Likes chai', conversationId: 'c1' }] } })).toEqual([{ text: 'Likes chai', conversationId: 'c1' }])
    expect(v1Memories(null)).toEqual([])
  })
  it('imports with kinds, skips duplicates and secrets', async () => {
    const ctx = fakeRouteContext()
    const backup = {
      app: 'pocketmind',
      memories: [
        { id: '1', text: 'Lives in Pune', source: 'auto', createdAt: 1, updatedAt: 2 },
        { id: '2', text: 'lives in pune', source: 'auto', createdAt: 1, updatedAt: 2 },
        { id: '3', text: 'Prefers TypeScript over Python', source: 'manual', createdAt: 1, updatedAt: 2 },
        { id: '4', text: 'Aadhaar 1234 5678 9012', source: 'manual', createdAt: 1, updatedAt: 2 },
      ],
    }
    expect(await harness.onImport!(backup, ctx)).toEqual({ memories: 2 })
    const rows = listMemories(ctx.db, { withEmbeddings: true })
    expect(rows.map((r) => [r.text, r.kind])).toEqual(
      expect.arrayContaining([
        ['Lives in Pune', 'fact'],
        ['Prefers TypeScript over Python', 'preference'],
      ]),
    )
    expect(rows.every((r) => r.embedding && r.source === 'import' && r.updatedAt === 2)).toBe(true)
    expect(await harness.onImport!(backup, ctx)).toEqual({ memories: 0 })
  })
})

describe('verification', () => {
  const input: TurnInput = {
    conversationId: 'conv1',
    history: [msg('user', 'EMI for ₹10 lakh at 9% for 5 years?')],
    userText: 'EMI for ₹10 lakh at 9% for 5 years?',
    attachments: undefined,
    options: { model: 'auto', effort: 'balanced', webSearch: 'auto', verify: true },
  }
  const plan: TurnPlan = {
    model: 'anthropic/claude-sonnet-5.5',
    fallbacks: [],
    effort: 'balanced',
    system: [{ role: 'system', content: 'You are PocketMind.' }],
    tools: [],
    verify: true,
    reason: '',
    taskType: 'math',
    maxTokens: 4000,
  }
  const transcript: ChatMessage[] = [
    { role: 'user', content: 'q' },
    { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'run_code', arguments: '{"code":"emi()"}' } }] },
    { role: 'tool', tool_call_id: 't1', content: 'EMI = 20758.36' },
  ]
  const draft = (text: string): LoopResult => ({ text, citations: [], artifacts: [], imageIds: [], usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 }, model: plan.model, steps: 2, finishReason: 'stop', transcript })

  it('picks a critic from a different family', () => {
    expect(pickCritic('anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash')).toBe('google/gemini-3.8-flash')
    expect(pickCritic('google/gemini-3.8-flash', 'google/gemini-3.8-flash')).toBe('openai/gpt-6.1-sol')
    expect(pickCritic('openai/gpt-6.1-sol', 'openai/gpt-6-luna')).toBe('google/gemini-3.8-flash')
  })

  it('collects tool evidence with the call that produced it', () => {
    expect(evidenceFrom(transcript)).toBe('### run_code({"code":"emi()"})\nEMI = 20758.36')
    expect(buildCriticInput(input, '', 'ev', 'draft', '2026-10-16')).toContain('<evidence>\nev')
  })

  it('parses critic output; minor-only issues never trigger a revision', () => {
    expect(parseCritic({ verdict: 'revise', issues: [{ type: 'format', severity: 'minor', detail: 'a bit long', fix: 'trim' }] }).verdict).toBe('pass')
    expect(parseCritic({ verdict: 'revise', issues: [{ type: 'math', severity: 'major', detail: 'EMI wrong', fix: '₹20,758' }] }).verdict).toBe('revise')
    expect(parseCritic('junk')).toEqual({ verdict: 'pass', issues: [] })
  })

  it('gives the critic the owner context the writer had (profile, memories, settings) but not the persona', async () => {
    const system = buildSystemMessages({
      now: NOW,
      settings: { timezone: 'Asia/Kolkata', locale: 'en-IN', currency: 'INR' },
      profile: { markdown: '## Work\n- Solo builder', updatedAt: 1, interviewDone: true },
      memories: [{ id: 'm', text: 'Laptop budget is ₹1.5 lakh', kind: 'goal', createdAt: 0, updatedAt: 0 }],
    })
    const owner = ownerContext(system)
    expect(owner).toContain('Solo builder')
    expect(owner).toContain('Laptop budget is ₹1.5 lakh')
    expect(owner).toContain('currency INR')
    expect(owner).not.toContain('chief of staff')
    const ctx = fakeRunContext()
    ctx.models.jsonReplies.critic = { verdict: 'pass', issues: [] }
    await verifyDraft(input, { ...plan, system }, draft('x'.repeat(200)), ctx)
    expect(String(ctx.models.calls[0]?.req.messages[1]?.content)).toContain('<owner_context>')
    expect(String(ctx.models.calls[0]?.req.messages[1]?.content)).toContain('Laptop budget is ₹1.5 lakh')
  })

  it('skips short drafts without calling the critic', async () => {
    const ctx = fakeRunContext()
    expect(await verifyDraft(input, plan, draft('About ₹20,758.'), ctx)).toEqual({ ok: true, issues: [] })
    expect(ctx.models.calls).toHaveLength(0)
  })

  it('passes a good draft', async () => {
    const ctx = fakeRunContext()
    ctx.models.jsonReplies.critic = { verdict: 'pass', issues: [] }
    const res = await verifyDraft(input, plan, draft('**EMI: about ₹20,758/month.** Over 5 years you pay ₹12.45 lakh in total, so ₹2.45 lakh is interest. A 6-year tenure drops the EMI to about ₹18,026.'), ctx)
    expect(res).toEqual({ ok: true, issues: [] })
    const criticCall = ctx.models.calls[0]!
    expect(criticCall.req.model).toBe('openai/gpt-6.1-sol')
    expect(String(criticCall.req.messages[1]?.content)).toContain('EMI = 20758.36')
  })

  it('revises with the writer model when the critic finds a major problem', async () => {
    const ctx = fakeRunContext()
    ctx.models.jsonReplies.critic = { verdict: 'revise', issues: [{ type: 'math', severity: 'major', detail: 'EMI stated as ₹18,500 but the tool computed ₹20,758', fix: 'Use ₹20,758' }] }
    ctx.models.textReplies.critic = '**EMI: about ₹20,758/month** for ₹10 lakh at 9% over 5 years; total interest about ₹2.45 lakh.'
    const res = await verifyDraft(input, plan, draft('**EMI: about ₹18,500/month.** Over 5 years you pay about ₹11.1 lakh in total, so the interest is roughly ₹1.1 lakh. Not bad at all.'), ctx)
    expect(res.ok).toBe(false)
    expect(res.revised).toContain('₹20,758')
    expect(res.issues[0]).toContain('⚠️ EMI stated as ₹18,500')
    const revise = ctx.models.calls.find((c) => c.kind === 'complete')!
    expect(revise.req.model).toBe(plan.model)
    expect(String(revise.req.messages[1]?.content)).toContain('<problems>')
  })

  it('treats a failing critic as a pass', async () => {
    const ctx = fakeRunContext()
    ctx.models.failJson.add('critic')
    ctx.models.textReplies.critic = 'no json here'
    expect((await verifyDraft(input, plan, draft('x'.repeat(200)), ctx)).ok).toBe(true)
  })
})
