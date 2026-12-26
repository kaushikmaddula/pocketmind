import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => (await import('./helpers/core')).fakeCore)

import { BrainError, type ModelChunk, type ModelRequest, type Tool } from '../../src/contracts'
import { runResearch } from '../../src/agents/research'
import { GENERATION_MODEL } from '../../src/core/generation'
import { fakeRun, FakeModels, result, usage } from './helpers/fakes'

type Attempt = (req: ModelRequest) => AsyncIterable<ModelChunk>
const question = 'What produces green auroras?'
const answer = 'Oxygen emits green light [1].'
const success: Attempt = async function* () {
  yield { type: 'text', delta: answer }
  yield { type: 'usage', usage: usage(0.002), model: GENERATION_MODEL }
  yield { type: 'finish', reason: 'stop' }
}

function fixture(attempts: Attempt[], options: { critic?: () => unknown; agentFails?: boolean } = {}) {
  const models = new FakeModels((r) => {
    if (r.responseSchema?.name === 'research_plan') return { json: { questions: [{ question }] } }
    if (r.responseSchema?.name === 'research_check') return { json: options.critic?.() ?? { ok: true, issues: [], revised: '' } }
    if (options.agentFails) throw new BrainError('provider_error', 'researcher failed')
    return result('Working notes that must never be shown as a report', { model: r.model })
  })
  const normal = models.stream.bind(models)
  const writerCalls: ModelRequest[] = []
  models.stream = async function* (req) {
    if (req.feature !== 'research') return yield* normal(req)
    const attempt = attempts[writerCalls.length]
    writerCalls.push(req)
    if (!attempt) throw new Error('Unexpected writer call')
    yield* attempt(req)
  }
  const tool: Tool = {
    name: 'web_search', description: 'Exa', parameters: {}, risk: 'read',
    run: vi.fn(async () => ({
      content: 'Exa evidence',
      citations: [
        { title: 'Aurora', url: 'https://one.example/test', snippet: 'Oxygen emits green light.' },
        { title: 'Atmosphere', url: 'https://two.example/test', snippet: '[Unsafe](https://other.example/a)' },
      ],
    })),
  }
  const ctx = fakeRun({ tools: [tool], models })
  const run = () => runResearch(ctx, { question, stream: true, depth: 'deep' })
  const step = () => [...ctx.steps.values()].find((s) => s.name === 'writer')
  return { ctx, run, step, tool, models, writerCalls }
}

afterEach(() => vi.useRealTimers())

describe('same-model research report recovery', () => {
  it('recovers reasoning-only output once using the existing sources, and accounts for both attempts', async () => {
    const f = fixture([async function* () {
      yield { type: 'reasoning', delta: 'hidden thought' }
      yield { type: 'usage', model: GENERATION_MODEL, usage: { ...usage(0.003, 80, 6000), reasoningTokens: 6000 } }
      yield { type: 'finish', reason: 'length' }
    }, success])
    const out = await f.run()
    expect(out.text).toBe(answer)
    expect(out.usage.reasoningTokens).toBe(6000)
    expect(out.usage.costUsd).toBeCloseTo(0.006)
    expect(f.writerCalls).toHaveLength(2)
    expect(f.tool.run).toHaveBeenCalledTimes(1)
    expect(f.step()).toMatchObject({ status: 'done', detail: expect.stringContaining('reasoning_only') })
    expect(f.ctx.events.some((e) => e.type === 'replace' && e.text === answer)).toBe(true)
    expect(JSON.stringify(f.ctx.events)).not.toContain('hidden thought')
    expect(JSON.stringify(f.writerCalls[1]?.messages)).not.toContain('Working notes')
    expect(JSON.stringify(f.writerCalls[1]?.messages)).toContain('Oxygen emits green light')
    for (const call of [...f.writerCalls, ...f.models.calls]) {
      expect(call.reasoning).toEqual({ enabled: false })
      expect(call.model).toBe(GENERATION_MODEL)
    }
  })

  it.each(['length', 'error'] as const)('replaces a partially streamed %s response instead of appending to it', async (reason) => {
    const f = fixture([async function* () {
      yield { type: 'text', delta: 'Unfinished [1]' }
      yield { type: 'finish', reason }
    }, success])
    const out = await f.run()
    expect(out.text).toBe(answer)
    let visible = ''
    for (const event of f.ctx.events) {
      if (event.type === 'text') visible += event.delta
      if (event.type === 'replace') visible = event.text
    }
    expect(visible).toBe(answer)
    expect(f.writerCalls).toHaveLength(2)
  })

  it('shows useful numbered Exa excerpts with safe failure categories if retry also fails', async () => {
    const f = fixture([async function* () {
      yield { type: 'finish', reason: 'stop' }
    }, async function* () {
      yield { type: 'text', delta: 'Partial draft' }
      throw new BrainError('provider_error', 'raw credential in provider message')
    }])
    const out = await f.run()
    expect(f.step()).toMatchObject({ status: 'error', detail: expect.stringContaining('empty → provider_error') })
    expect(out.text).toContain('Source notes')
    expect(out.text).toContain('[1] **one.example**')
    expect(out.text).toContain('Oxygen emits green light')
    expect(out.text).not.toMatch(/Working notes|Partial draft|other\.example/)
    expect(out.citations).toHaveLength(2)
    expect(JSON.stringify(f.ctx.events)).not.toContain('raw credential')
    expect(f.models.calls.some((r) => r.feature === 'critic')).toBe(false)
  })

  it('bounds both attempts even when a stream never resolves, with no further search', async () => {
    vi.useFakeTimers()
    const stall: Attempt = async function* () { await new Promise(() => {}) }
    const f = fixture([stall, stall])
    const pending = f.run()
    await vi.advanceTimersByTimeAsync(70_001)
    const out = await pending
    expect(f.writerCalls).toHaveLength(2)
    expect(f.writerCalls.every((r) => r.signal?.aborted)).toBe(true)
    expect(f.step()?.detail).toContain('timeout → timeout')
    expect(out.text).toContain('Source notes')
    expect(f.tool.run).toHaveBeenCalledTimes(1)
  })

  it('keeps Exa evidence if the researcher failed after retrieval', async () => {
    const f = fixture([success], { agentFails: true })
    const out = await f.run()
    expect(out.citations).toHaveLength(2)
    expect(out.text).toBe(answer)
    expect(f.tool.run).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(f.writerCalls[0]?.messages)).not.toContain('researcher failed')
  })

  it('rejects a fabricated source number and never passes a failed check off as a verified answer', async () => {
    const f = fixture([async function* () {
      yield { type: 'text', delta: 'Wrong [67]' }
      yield { type: 'finish', reason: 'stop' }
    }, success], { critic: () => ({ ok: false, issues: ['Missing support'], revised: 'Wrong again [34]' }) })
    const out = await f.run()
    expect(f.step()?.detail).toContain('invalid_citations')
    expect(out.text).toContain('Source notes')
    expect(out.text).not.toContain('Wrong')
    expect([...f.ctx.steps.values()].find((s) => s.kind === 'check')?.status).toBe('error')
  })

  it('labels a draft if the separate critic is unavailable, without exposing the error', async () => {
    const f = fixture([success], { critic: () => { throw new BrainError('rate_limited', 'private error') } })
    const out = await f.run()
    expect(out.text).toContain('Source check incomplete')
    expect(out.text).toContain(answer)
    expect(JSON.stringify(f.ctx.events)).not.toContain('private error')
  })

  it.each(['cancelled', 'budget_exceeded'] as const)('propagates %s without another attempt', async (code) => {
    const f = fixture([async function* () { throw new BrainError(code, code) }])
    await expect(f.run()).rejects.toMatchObject({ code })
    expect(f.writerCalls).toHaveLength(1)
    expect(f.step()?.status).toBe('error')
    expect(f.ctx.events.some((event) => event.type === 'replace')).toBe(false)
  })
})
