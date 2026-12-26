import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => (await import('./helpers/core')).fakeCore)

import { BrainError, type LoopOptions, type ToolCall } from '../../src/contracts'
import { runResearch } from '../../src/agents/research'
import { runAgent } from '../../src/agents/subagent'
import { GENERATION_MODEL } from '../../src/core/generation'
import { runAgentLoopImpl } from '../../src/core/loop'
import { createLedger } from '../../src/core/usage'
import { webFetch } from '../../src/tools/web-fetch'
import { webSearch } from '../../src/tools/web-search'
import { FakeModels, fakeRun, makeDb, result, testSettings } from './helpers/fakes'

afterEach(() => vi.restoreAllMocks())

const query = 'What makes auroras green?'
const url = 'https://example.org/facts'
const tools = [webSearch, webFetch]
const env = { EXA_API_KEY: 'fake-for-unit-tests' }
function transport() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => Response.json({
    results: [{ url, title: 'Auroras', highlights: ['Oxygen'], text: 'Oxygen emits green light.' }],
    costDollars: { total: String(input).endsWith('/search') ? 0.007 : 0.001 },
  }))
}
function options(patch: Partial<LoopOptions> = {}): LoopOptions {
  return {
    onlineQuery: query, tools, feature: 'chat', streamToOwner: true, model: 'stale-model',
    messages: [
      { role: 'system', content: 'Private profile and saved instructions' },
      { role: 'user', content: 'Private conversation history' },
      { role: 'user', content: query },
    ],
    ...patch,
  }
}
function call(id: string, name: string, args: Record<string, unknown>): ToolCall {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } }
}

describe('Exa on every eligible request', () => {
  it('runs before generation even without a tool selection, sends only the new query and emits retrieved citations', async () => {
    const fetch = transport()
    const models = new FakeModels((r) => {
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(r.model).toBe(GENERATION_MODEL)
      expect(r.messages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringContaining('Oxygen') })
      return result('Oxygen [1]', { model: r.model, citations: [{ url: 'https://invented.example/' }] })
    })
    const ctx = fakeRun({ env, tools, models })
    const out = await runAgentLoopImpl(ctx, options({ tools: [] }))
    const [endpoint, init] = fetch.mock.calls[0]!
    expect(endpoint).toBe('https://api.exa.ai/search')
    expect(JSON.parse(String(init?.body)).query).toBe(query)
    expect(String(init?.body)).not.toMatch(/profile|history|instructions|fake-for-unit-tests/i)
    expect(out.citations.map((c) => c.url)).toEqual([url])
    expect(ctx.events.filter((e) => e.type === 'citations')).toHaveLength(1)
    expect(ctx.charges.map((c) => c.usage.costUsd)).toEqual([0.007])
    expect(models.calls).toHaveLength(1)
  })

  it.each([
    'Help me plan my trip to Tokyo',
    'What is my best option for a laptop under $1000?',
    'Summarize https://example.org/current',
    'Compare these public transit options. '.repeat(50),
  ])('uses Exa for ordinary public requests and keeps long queries bounded', async (onlineQuery) => {
    const fetch = transport()
    await runAgentLoopImpl(fakeRun({ env, tools }), options({ onlineQuery }))
    expect(fetch).toHaveBeenCalledTimes(1)
    const request = JSON.parse(String(fetch.mock.calls[0]![1]?.body))
    expect(request.query.length).toBeLessThanOrEqual(600)
    expect(onlineQuery.startsWith(request.query)).toBe(true)
  })

  it('checks the full message for sensitive material before shortening it', async () => {
    const fetch = transport()
    await runAgentLoopImpl(fakeRun({ env, tools }), options({ onlineQuery: 'Transit options. '.repeat(100) + 'Contact person@example.org' }))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shares lookups between simultaneous agents and starts fresh for a new request', async () => {
    const fetch = transport()
    const ctx = fakeRun({ env, tools })
    await Promise.all([runAgent({ role: 'researcher', task: query }, ctx), runAgent({ role: 'analyst', task: query }, ctx)])
    expect(fetch).toHaveBeenCalledTimes(1)
    await runAgentLoopImpl(fakeRun({ env, tools }), options())
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('blocks invented follow-up URLs, shares one page read and never sends model arguments to Exa', async () => {
    const fetch = transport()
    let round = 0
    const models = new FakeModels(() => ++round === 1 ? result('', { toolCalls: [
      call('one', 'web_search', { query: 'private-doc' }),
      call('two', 'web_fetch', { url: 'https://example.org/private-doc' }),
      call('three', 'web_fetch', { url, fresh: true, question: 'private-doc' }),
      call('four', 'web_fetch', { url, fresh: true }),
    ] }) : result('Done'))
    const ctx = fakeRun({ env, tools, models })
    const out = await runAgentLoopImpl(ctx, options())
    expect(fetch.mock.calls.map(([endpoint]) => endpoint)).toEqual(['https://api.exa.ai/search', 'https://api.exa.ai/contents'])
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('private-doc')
    expect(out.citations).toHaveLength(1)
    expect(ctx.charges.map((c) => c.usage.costUsd)).toEqual([0.007, 0.001])
    expect([...ctx.steps.values()].some((s) => s.status === 'error' && s.name === 'web_fetch')).toBe(true)
  })

  it.each([
    'Find my personal notes', 'OTP 123456', 'Contact person@example.org', 'Call +91 98765 43210',
    'https://example.org/?token=hello', 'Look up http://localhost:8000', 'Do not browse for this',
    'Use sk-aaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bank account details', 'Do not use the web',
  ])('keeps sensitive or opted-out text offline (%s)', async (onlineQuery) => {
    const fetch = transport()
    const models = new FakeModels(() => result('ok'))
    const ctx = fakeRun({ env, tools, models })
    await runAgentLoopImpl(ctx, options({ onlineQuery }))
    expect(fetch).not.toHaveBeenCalled()
    expect(models.calls[0]?.tools).toBeUndefined()
    expect([...ctx.steps.values()].some((s) => s.status === 'skipped')).toBe(true)
  })

  it.each(['temporary', 'attachment', 'off', 'owner-off', 'internal'])('keeps %s requests offline even when tools are declared', async (kind) => {
    const fetch = transport()
    const models = new FakeModels(() => result('ok'))
    const ctx = fakeRun({ env, tools, models, settings: testSettings({ webSearchDefault: kind === 'owner-off' ? 'off' : 'on' }) })
    ctx.incognito = kind === 'temporary'
    ctx.hasAttachments = kind === 'attachment'
    await runAgentLoopImpl(ctx, options({ onlineQuery: kind === 'internal' ? undefined : query, webOff: kind === 'off' ? true : undefined }))
    expect(fetch).not.toHaveBeenCalled()
    expect(models.calls[0]?.tools).toBeUndefined()
    expect(ctx.webSession).toBeUndefined()
  })

  it('reports outage without leaking provider output or switching to another service', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('raw secret', { status: 503 }))
    const models = new FakeModels(() => result('Draft'))
    const ctx = fakeRun({ env, tools, models })
    const answer = await runAgentLoopImpl(ctx, options())
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(answer.text).toMatch(/^Exa search failed/)
    expect([...ctx.steps.values()][0]?.status).toBe('error')
    expect(JSON.stringify([ctx.events, models.calls])).not.toContain('raw secret')
    expect(answer.citations).toEqual([])
    expect(models.calls[0]?.tools).toBeUndefined()
  })

  it('exposes a missing search key or disabled tool without making requests', async () => {
    const fetch = transport()
    const ctx = fakeRun({ tools })
    await runAgentLoopImpl(ctx, options({ tools: ctx.tools() }))
    expect(fetch).not.toHaveBeenCalled()
    expect([...ctx.steps.values()][0]).toMatchObject({ title: 'Exa unavailable', status: 'error' })
  })

  it('never sends private writer instructions to the research planner or Exa, and deduplicates identical angles', async () => {
    const fetch = transport()
    const models = new FakeModels((r) => {
      if (r.responseSchema?.name === 'research_plan') return { json: { questions: [{ question: query }, { question: query }, { question: 'private history' }] } }
      if (r.responseSchema?.name === 'research_check') return { json: { ok: true } }
      return result('Oxygen [1]', { model: r.model })
    })
    const ctx = fakeRun({ env, tools, models })
    const out = await runResearch(ctx, { question: query, stream: true, system: [{ role: 'system', content: 'private writer instructions' }] })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(fetch.mock.calls)).not.toMatch(/private|instructions/i)
    expect(JSON.stringify(models.calls[0])).not.toContain('private writer instructions')
    expect(out.questions).toEqual([query])
    expect(models.calls.filter((r) => r.feature === 'agent:researcher')).toHaveLength(1)
    expect(out.citations.map((c) => c.url)).toEqual([url])
  })

  it('runs one search for the validated owner request when every proposed angle is sensitive', async () => {
    const fetch = transport()
    const models = new FakeModels((r) => {
      if (r.responseSchema?.name === 'research_plan') return { json: { questions: [{ question: 'private notes' }] } }
      if (r.responseSchema?.name === 'research_check') return { json: { ok: true } }
      return result('Oxygen [1]', { model: r.model })
    })
    const ctx = fakeRun({ env, tools, models })
    const out = await runResearch(ctx, { question: query, stream: true })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(out.questions).toEqual([query])
    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).query).toBe(query)
  })

  it('checks estimated cost before any transport or model call', async () => {
    const fetch = transport()
    const models = new FakeModels(() => result('draft'))
    const ctx = fakeRun({ env, tools, models })
    ctx.reserveCost = () => { throw new BrainError('budget_exceeded', 'Insufficient funds', false, 402) }
    const out = await runAgentLoopImpl(ctx, options())
    expect(out.finishReason).toBe('budget_exceeded')
    expect(fetch).not.toHaveBeenCalled()
    expect(models.calls).toHaveLength(0)
  })

  it('reserves simultaneous Exa estimates against task and owner caps until released', () => {
    const db = makeDb()
    db.run('CREATE TABLE usage (day TEXT, cost_usd REAL)')
    const settings = () => testSettings({ budget: { dailyUsd: 0.012, monthlyUsd: 1, perTaskUsd: 0.01 } })
    const first = createLedger(db, settings, 'first')
    const second = createLedger(db, settings, 'second')
    const release = first.reserve(0.007)
    expect(() => first.reserve(0.004)).toThrow(/budget/)
    expect(() => second.reserve(0.007)).toThrow(/budget/)
    release()
    release()
    const finish = second.reserve(0.007)
    expect(() => first.reserve(0.007)).toThrow(/budget/)
    finish()
  })
})
