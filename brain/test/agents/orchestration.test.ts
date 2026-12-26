import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => (await import('./helpers/core')).fakeCore)

import type { ModelRequest, Tool, TurnInput, TurnPlan } from '../../src/contracts'
import { agents } from '../../src/agents'
import { judgePrompt, normalizeCouncil, runCouncil } from '../../src/agents/council'
import { numberSources, runResearch } from '../../src/agents/research'
import { resolveTools } from '../../src/agents/roles'
import { webSearch } from '../../src/tools/web-search'
import { webFetch } from '../../src/tools/web-fetch'
import { runAgent } from '../../src/agents/subagent'
import { FakeModels, fakeRun, result, testSettings, usage } from './helpers/fakes'

const sys = (r: ModelRequest) => (r.messages[0]?.role === 'system' ? String(r.messages[0].content) : '')
const userText = (r: ModelRequest) => {
  const u = [...r.messages].reverse().find((m) => m.role === 'user')
  return typeof u?.content === 'string' ? u.content : ''
}

function searchTool(): Tool {
  return {
    name: 'web_search',
    description: 'search',
    parameters: { type: 'object', properties: { q: { type: 'string' } } },
    risk: 'read',
    async run(args) {
      const q = String(args.q)
      return { content: `results for ${q}`, citations: [{ url: `https://example.com/${encodeURIComponent(q)}`, title: q }] }
    },
  }
}

describe('resolveTools', () => {
  const t = (name: string): Tool => ({ name, description: '', parameters: {}, risk: 'read', run: async () => ({ content: '' }) })
  it('matches exact names and prefix wildcards, keeping registry order', () => {
    const all = [t('web_search'), t('github_repos'), t('github_prs'), t('vercel_projects'), t('run_code')]
    expect(resolveTools(all, ['run_code', 'github_*']).map((x) => x.name)).toEqual(['github_repos', 'github_prs', 'run_code'])
    expect(resolveTools(all, [])).toEqual([])
  })
})

describe('runAgent (subagents)', () => {
  it('routes an agent from public search to a source through Exa only and charges both requests', async () => {
    const url = 'https://example.org/facts'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const page = { url, title: 'Facts', highlights: ['Excerpt'], text: 'Page text' }
      return Response.json({ results: [page], costDollars: { total: String(input).endsWith('/search') ? 0.007 : 0.001 } })
    })
    try {
      const models = new FakeModels((r) => {
        const n = r.messages.filter((m) => m.role === 'tool').length
        if (n >= 2) return result('Summary', { citations: [{ url: 'https://invented.example/' }] })
        const name = n === 0 ? 'web_search' : 'web_fetch'
        return result('', { toolCalls: [{
          id: 'step' + n, type: 'function', function: { name, arguments: JSON.stringify(n === 0 ? { query: 'public facts' } : { url }) },
        }] })
      })
      const ctx = fakeRun({ models, tools: [webSearch, webFetch], env: { EXA_API_KEY: 'mock' } })
      const output = await runAgent({ role: 'researcher', task: 'facts' }, ctx)
      expect(fetchMock.mock.calls.map(([input]) => input)).toEqual(['https://api.exa.ai/search', 'https://api.exa.ai/contents'])
      expect(ctx.charges.map((c) => c.usage.costUsd)).toEqual([0.007, 0.001])
      expect(output.costUsd).toBeGreaterThanOrEqual(0.008)
      expect(output.citations.map((c) => c.url)).toEqual([url, url])
      expect(numberSources([output]).sources).toHaveLength(1)
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('uses the role model from settings.routing, a silent loop, and nests under the agent step', async () => {
    const models = new FakeModels((r) => {
      if (r.tools?.length && !r.messages.some((m) => m.role === 'tool')) {
        return result('', { toolCalls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"q":"redmi note 15 price"}' } }], model: r.model })
      }
      return result('## Findings\n- ₹21,999 on Amazon.in (https://amazon.in/x)', { model: r.model, usage: usage(0.002) })
    })
    const ctx = fakeRun({ models, tools: [searchTool()] })
    const r = await runAgent({ role: 'researcher', task: 'Price of Redmi Note 15 in India', parentStepId: 'parent' }, ctx)
    expect(r.model).toBe('test/researcher')
    expect(r.text).toContain('₹21,999')
    expect(r.citations[0]?.url).toContain('example.com')
    expect(models.calls[0]?.feature).toBe('agent:researcher')
    expect(sys(models.calls[0] as ModelRequest)).toMatch(/Role: Researcher/)
    expect(sys(models.calls[0] as ModelRequest)).toMatch(/Kaushik/)
    // no text was streamed to the owner
    expect(ctx.events.some((e) => e.type === 'text')).toBe(false)
    const agentStep = ctx.steps.get(r.stepId)
    expect(agentStep?.parentId).toBe('parent')
    expect(agentStep?.status).toBe('done')
    const toolStep = [...ctx.steps.values()].find((s) => s.kind === 'tool')
    expect(toolStep?.parentId).toBe(r.stepId)
  })

  it('never gives subagents orchestration tools or web plugin fallbacks', async () => {
    const models = new FakeModels((r) => result('done', { model: r.model }))
    const spawn: Tool = { name: 'spawn_agents', description: '', parameters: {}, risk: 'read', run: async () => ({ content: '' }) }
    const ctx = fakeRun({ models, tools: [spawn] })
    await runAgent({ role: 'custom', task: 'x', tools: ['spawn_agents', 'web_search'] }, ctx)
    expect(models.calls[0]?.tools).toBeUndefined()
    expect(models.calls[0]?.plugins).toBeUndefined()
  })

  it('asks once more for the report when the model ends a tool run with an empty message', async () => {
    const models = new FakeModels((r) => {
      if (r.toolChoice === 'none' && String(r.messages.at(-1)?.content).startsWith('Stop using tools')) return result('## Findings\n- ₹8,499 at the shop (https://shop.example/pi5)', { model: r.model })
      if (!r.messages.some((m) => m.role === 'tool')) return result('', { model: r.model, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"q":"pi 5"}' } }] })
      return result('', { model: r.model })
    })
    const ctx = fakeRun({ models, tools: [searchTool()] })
    const r = await runAgent({ role: 'shopper', task: 'Price of Raspberry Pi 5 8GB' }, ctx)
    expect(r.text).toContain('₹8,499')
    expect(ctx.steps.get(r.stepId)?.status).toBe('done')
  })

  it('stops at its dollar cap', async () => {
    let n = 0
    const models = new FakeModels((r) =>
      result('', {
        model: r.model,
        usage: usage(0.05),
        toolCalls: [{ id: `c${++n}`, type: 'function', function: { name: 'web_search', arguments: '{"q":"x"}' } }],
      }),
    )
    const ctx = fakeRun({ models, tools: [searchTool()] })
    const r = await runAgent({ role: 'researcher', task: 'loop forever', budgetUsd: 0.08, maxSteps: 10 }, ctx)
    expect(r.stopped).toBe('budget')
    expect(models.calls.length).toBeLessThanOrEqual(3)
    expect(ctx.steps.get(r.stepId)?.status).toBe('error')
    expect(ctx.steps.get(r.stepId)?.detail).toMatch(/budget/)
  })

  it('caps by settings.budget.perTaskUsd too', async () => {
    const models = new FakeModels((r) => result('', { model: r.model, usage: usage(0.3), toolCalls: [{ id: 'c', type: 'function', function: { name: 'web_search', arguments: '{}' } }] }))
    const ctx = fakeRun({ models, tools: [searchTool()], settings: testSettings({ budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 0.2 } }) })
    const r = await runAgent({ role: 'coder', task: 'x' }, ctx)
    expect(r.stopped).toBe('budget')
  })

  it('applies an assistant (instructions, model, tools)', async () => {
    const models = new FakeModels((r) => result('₹ answer', { model: r.model }))
    const ctx = fakeRun({ models })
    const r = await runAgent({ role: 'custom', task: 'EMI for ₹10L at 9% for 5y', assistantId: 'builtin-money' }, ctx)
    expect(sys(models.calls[0] as ModelRequest)).toMatch(/personal-finance assistant for someone in India/)
    expect(r.model).toBe('test/chat')
  })

  it('agents.hooks.runAgent is wired', async () => {
    const ctx = fakeRun({ models: new FakeModels(() => result('hi')) })
    const r = await agents.hooks.runAgent({ role: 'tutor', task: 'explain' }, ctx)
    expect(r.role).toBe('tutor')
    expect(r.text).toBe('hi')
  })
})

function researchModels(opts: { revise?: boolean } = {}) {
  return new FakeModels((r) => {
    if (r.responseSchema?.name === 'research_plan') {
      return { json: { questions: [{ question: 'Q1 prices', why: 'cost' }, { question: 'Q2 reviews', why: 'quality' }, { question: 'Q3 warranty', why: 'risk' }], answerShape: 'table' } }
    }
    if (r.responseSchema?.name === 'research_check') {
      return { json: opts.revise ? { ok: false, issues: ['[2] does not support the warranty claim'], revised: 'REVISED ANSWER with [1] and [3], long enough to be a real replacement of the draft answer.' } : { ok: true, issues: [], revised: '' } }
    }
    if (r.feature === 'agent:researcher') {
      const q = userText(r).split('\n')[0] ?? ''
      if (!r.messages.some((m) => m.role === 'tool')) return result('', { model: r.model, toolCalls: [{ id: 't', type: 'function', function: { name: 'web_search', arguments: JSON.stringify({ q }) } }] })
      return result(`## Findings\n- fact about ${q} (https://shared.example/page)`, { model: r.model, usage: usage(0.003) })
    }
    if (r.feature === 'research') return result('Draft answer citing [1] and [2]. Sources: [1] [2]', { model: r.model, usage: usage(0.01) })
    return result('?')
  })
}

describe('deep research orchestration', () => {
  it('plans → researches in parallel → writes (streamed) → checks', async () => {
    const models = researchModels()
    const ctx = fakeRun({ models, tools: [searchTool()] })
    const out = await runResearch(ctx, { question: 'Best 5G phone under ₹25,000?', depth: 'quick', stream: true })
    expect(out.questions).toHaveLength(3)
    const researcherCalls = models.calls.filter((c) => c.feature === 'agent:researcher')
    expect(researcherCalls.length).toBe(6) // 3 researchers × (tool call + final)
    // writer got numbered, deduped sources: only the 3 retrieved URLs
    expect(out.citations.map((c) => c.url)).toHaveLength(3)
    expect(out.citations.map((c) => c.url)).not.toContain('https://shared.example/page')
    const writer = models.calls.find((c) => c.feature === 'research' && !c.responseSchema) as ModelRequest
    expect(userText(writer)).toContain('[1] ')
    expect(userText(writer)).toContain('Best 5G phone under ₹25,000?')
    expect(writer.model).toBe('test/writer')
    // streamed text events, then citations
    const text = ctx.events.filter((e) => e.type === 'text').map((e) => (e.type === 'text' ? e.delta : '')).join('')
    expect(text).toBe('Draft answer citing [1] and [2]. Sources: [1] [2]')
    expect(ctx.events.some((e) => e.type === 'citations')).toBe(true)
    expect(out.text).toBe(text)
    // steps: plan, research group, 3 agents, writer, check
    const kinds = [...ctx.steps.values()].map((s) => s.kind)
    expect(kinds.filter((k) => k === 'plan')).toHaveLength(1)
    expect(kinds.filter((k) => k === 'check')).toHaveLength(1)
    expect([...ctx.steps.values()].filter((s) => s.name === 'researcher')).toHaveLength(3)
  })

  it('critic rewrites the answer with a replace event when it finds material issues', async () => {
    const ctx = fakeRun({ models: researchModels({ revise: true }), tools: [searchTool()] })
    const out = await runResearch(ctx, { question: 'q', depth: 'quick', stream: true })
    expect(out.text).toMatch(/^REVISED ANSWER/)
    expect(out.issues).toEqual(['[2] does not support the warranty claim'])
    expect(ctx.events.some((e) => e.type === 'replace')).toBe(true)
  })

  it('falls back to a single question when the planner fails', async () => {
    const models = new FakeModels((r) => {
      if (r.responseSchema?.name === 'research_plan') throw new Error('bad json')
      if (r.responseSchema?.name === 'research_check') return { json: { ok: true, issues: [], revised: '' } }
      return result('answer', { model: r.model })
    })
    const out = await runResearch(fakeRun({ models, tools: [searchTool()] }), { question: 'only one', stream: false })
    expect(out.questions).toEqual(['only one'])
  })

  it('cannot turn model annotations or arbitrary report links into verified Exa findings', async () => {
    const models = new FakeModels((r) => result('see https://model.example/a', { model: r.model, citations: [{ url: 'https://model.example/b' }] }))
    const out = await runResearch(fakeRun({ models, tools: [searchTool()] }), { question: 'q', stream: true })
    expect(out.citations).toEqual([])
    expect(out.text).toContain('without any verified Exa sources')
    expect(models.calls.some((r) => r.model === 'test/writer')).toBe(false)
  })

  it('skips model calls if Exa is unavailable', async () => {
    const models = researchModels()
    const out = await runResearch(fakeRun({ models }), { question: 'q', stream: true })
    expect(out.text).toContain('EXA_API_KEY')
    expect(models.calls).toHaveLength(0)
  })

  it('numberSources dedupes by URL and rejects unverified inline links', () => {
    const r = numberSources([
      { role: 'researcher', text: 'see https://a.com/x. and https://b.com', citations: [{ url: 'https://a.com/x' }], artifacts: [], costUsd: 0, model: '', stepId: '' },
      { role: 'researcher', text: '', citations: [{ url: 'https://a.com/x/' }, { url: 'ftp://nope' }], artifacts: [], costUsd: 0, model: '', stepId: '' },
    ])
    expect(r.sources.map((s) => s.url)).toEqual(['https://a.com/x'])
  })

  it('runDelegated(research) returns a LoopResult with the cited answer', async () => {
    const ctx = fakeRun({ models: researchModels(), tools: [searchTool()] })
    const input: TurnInput = {
      conversationId: 'c',
      history: [{ id: 'u', conversationId: 'c', role: 'user', text: 'Compare A vs B', status: 'complete', createdAt: 0 }],
      userText: 'Compare A vs B',
      attachments: [],
      options: { model: 'auto', effort: 'deep', webSearch: 'auto', verify: false },
    }
    const plan: TurnPlan = { model: 'test/chat', fallbacks: [], effort: 'balanced', system: [{ role: 'system', content: 'PROFILE: lives in Hyderabad' }], tools: [], verify: false, delegate: 'research', reason: '', taskType: 'research' }
    const r = await agents.hooks.runDelegated(input, plan, ctx)
    expect(r.text).toContain('Draft answer')
    expect(r.citations.length).toBeGreaterThan(0)
    // the writer sees the harness profile
    const writer = (ctx.models as FakeModels).calls.find((c) => c.feature === 'research' && !c.responseSchema) as ModelRequest
    expect(writer.messages[0]).toEqual({ role: 'system', content: 'PROFILE: lives in Hyderabad' })
    // the evidence travels in the transcript as tool messages, so the harness verifier can check claims against it
    const tools = r.transcript.filter((m) => m.role === 'tool')
    expect(tools).toHaveLength(4) // 3 researchers (the fake planner returns 3) + the numbered source list
    expect(tools.at(-1)?.content).toMatch(/^\[1\] /)
  })
})

describe('council', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('asks every model in parallel (a step each), then a judge merges and lists disagreements', async () => {
    const models = new FakeModels((r) => {
      if (r.model === 'm/bad') throw new Error('provider down')
      if (r.feature === 'council' && userText(r).includes('# Answers from the council')) return result('MERGED\n\n**Where the models disagreed**\n- price', { model: r.model, usage: usage(0.02) })
      return result(`answer from ${r.model}`, { model: r.model, usage: usage(0.01) })
    })
    const ctx = fakeRun({ models })
    const out = await runCouncil(ctx, { messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'Which laptop?' }], question: 'Which laptop?', models: ['m/a', 'm/b', 'm/bad'], judgeModel: 'm/judge', stream: true })
    expect(out.answers.filter((a) => !a.error)).toHaveLength(2)
    expect(out.text).toMatch(/^MERGED/)
    expect(out.model).toBe('m/judge')
    expect(out.usage.costUsd).toBeCloseTo(0.04)
    const steps = [...ctx.steps.values()]
    expect(steps.filter((s) => s.name === 'council' && s.parentId)).toHaveLength(3)
    expect(steps.find((s) => s.model === 'm/bad')?.status).toBe('error')
    expect(steps.find((s) => s.name === 'judge')?.status).toBe('done')
    const judgeReq = models.calls.find((c) => c.model === 'm/judge') as ModelRequest
    expect(userText(judgeReq)).toContain('Answer A (a)')
    expect(userText(judgeReq)).toContain('Answer B (b)')
    expect(ctx.events.filter((e) => e.type === 'text').length).toBeGreaterThan(0)
  })

  it('skips the judge when only one model answered', async () => {
    const models = new FakeModels((r) => {
      if (r.model !== 'm/a') throw new Error('down')
      return result('solo', { model: r.model })
    })
    const out = await runCouncil(fakeRun({ models }), { messages: [{ role: 'user', content: 'q' }], question: 'q', models: ['m/a', 'm/b'], judgeModel: 'm/j', stream: false })
    expect(out.text).toMatch(/^solo/)
    expect(models.calls.some((c) => c.model === 'm/j')).toBe(false)
  })

  it('normalizeCouncil dedupes, drops auto, fills to two, caps at four', () => {
    expect(normalizeCouncil(['a/x', 'a/x', 'auto'], ['b/y', 'c/z'])).toEqual(['a/x', 'b/y'])
    expect(normalizeCouncil(['1/a', '2/b', '3/c', '4/d', '5/e'], [])).toHaveLength(4)
    expect(normalizeCouncil(undefined, ['b/y', 'c/z', 'd/w'])).toEqual(['b/y', 'c/z'])
  })

  it('judge prompt excludes failed answers', () => {
    const p = judgePrompt('q', [
      { model: 'x/a', text: 'one', costUsd: 0 },
      { model: 'x/b', text: '', error: 'down', costUsd: 0 },
    ])
    expect(p).toContain('Answer A (a)')
    expect(p).not.toContain('Answer B')
  })

  it('runDelegated(council) uses plan.council and the plan model as judge', async () => {
    const models = new FakeModels((r) => result(r.model === 'test/chat' ? 'JUDGED' : `from ${r.model}`, { model: r.model }))
    const ctx = fakeRun({ models })
    const input: TurnInput = {
      conversationId: 'c',
      history: [{ id: 'u', conversationId: 'c', role: 'user', text: 'Q?', status: 'complete', createdAt: 0 }],
      userText: 'Q?',
      attachments: [],
      options: { model: 'auto', effort: 'balanced', webSearch: 'auto', verify: false, council: ['p/1', 'p/2', 'p/3'] },
    }
    const plan: TurnPlan = { model: 'test/chat', fallbacks: [], effort: 'balanced', system: [], tools: [], verify: false, delegate: 'council', council: ['p/1', 'p/2', 'p/3'], reason: '', taskType: 'chat' }
    const r = await agents.hooks.runDelegated(input, plan, ctx)
    expect(r.text).toBe('JUDGED')
    expect(models.calls.filter((c) => c.model.startsWith('p/'))).toHaveLength(3)
    expect(r.transcript.filter((m) => m.role === 'tool').map((m) => (m.role === 'tool' ? m.content : ''))).toEqual(['from p/1', 'from p/2', 'from p/3'])
  })
})
