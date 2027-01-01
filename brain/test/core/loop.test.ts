import { afterEach, describe, expect, it } from 'vitest'
import type { ModelInfo } from '../../../shared/protocol'
import { BrainError, type ModelChunk, type ModelClient, type ModelRequest, type RunContext, type Tool } from '../../src/contracts'
import { runAgentLoop } from '../../src/core/api'
import type { BrainCore, CoreRunContext } from '../../src/core/core'
import { chargingClient } from '../../src/core/usage'
import { apiJson, withCore } from './helpers'

/** Scripted ModelClient: each stream() call plays the next chunk list. */
function fakeModels(script: ModelChunk[][], seen: ModelRequest[] = []): ModelClient {
  const queue = [...script]
  return {
    async *stream(req) {
      seen.push(structuredClone({ ...req, signal: undefined }))
      const chunks = queue.shift() ?? [{ type: 'text', delta: 'out of script' }, { type: 'finish', reason: 'stop' }]
      for (const c of chunks) {
        if (req.signal?.aborted) throw new BrainError('cancelled', 'Stopped', false, 499)
        await new Promise((r) => setTimeout(r, 1))
        yield c
      }
    },
    complete: async () => {
      throw new Error('not used')
    },
    json: async () => {
      throw new Error('not used')
    },
    embed: async () => [],
    catalog: async () => [] as ModelInfo[],
    getModel: async () => undefined,
  }
}

const usage = (costUsd: number): ModelChunk => ({ type: 'usage', usage: { inputTokens: 10, outputTokens: 5, costUsd }, model: 'fake/model' })
const call = (id: string, name: string, args: unknown): ModelChunk => ({ type: 'tool_call', call: { id, type: 'function', function: { name, arguments: JSON.stringify(args) } } })
const say = (text: string, cost = 0.001): ModelChunk[] => [{ type: 'text', delta: text }, usage(cost), { type: 'finish', reason: 'stop' }]

/** A RunContext from the real DO with the model client swapped (charging still goes through the run's ledger). */
function ctxWith(core: BrainCore, models: ModelClient): CoreRunContext {
  const base = core.createRun({}) as CoreRunContext
  return Object.create(base, { models: { value: chargingClient(models, base.state.ledger) } }) as CoreRunContext
}

async function waitFor<T>(fn: () => T | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = fn()
    if (v !== undefined) return v
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}

afterEach(async () => {
  await apiJson('/v1/settings', { method: 'PATCH', json: { budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 1.5 }, autoApproveTools: [] } })
})

describe('runAgentLoop', () => {
  it('runs parallel tool calls as steps and feeds results back', async () => {
    await withCore(async (core) => {
      const ran: string[] = []
      let concurrent = 0
      let maxConcurrent = 0
      const weather: Tool = {
        name: 'weather',
        description: 'Weather for a city',
        parameters: { type: 'object', properties: { city: { type: 'string' } } },
        risk: 'read',
        title: (a) => `Checking weather in ${a.city}`,
        async run(args) {
          concurrent++
          maxConcurrent = Math.max(maxConcurrent, concurrent)
          await new Promise((r) => setTimeout(r, 20))
          concurrent--
          ran.push(String(args.city))
          return { content: `${args.city}: 31°C`, citations: [{ url: `https://weather.example/${args.city}` }] }
        },
      }
      const seen: ModelRequest[] = []
      const ctx = ctxWith(
        core,
        fakeModels(
          [
            [{ type: 'text', delta: 'Let me check. ' }, call('c1', 'weather', { city: 'Hyderabad' }), call('c2', 'weather', { city: 'Pune' }), usage(0.002), { type: 'finish', reason: 'tool_calls' }],
            say('Hyderabad 31°C, Pune 31°C.'),
          ],
          seen,
        ),
      )
      const result = await runAgentLoop(ctx, { model: 'fake/model', messages: [{ role: 'user', content: 'weather?' }], tools: [weather], feature: 'chat', streamToOwner: true })
      expect(ran.sort()).toEqual(['Hyderabad', 'Pune'])
      expect(maxConcurrent).toBe(2)
      expect(result.steps).toBe(2)
      expect(result.text).toContain('Hyderabad 31°C, Pune 31°C.')
      expect(result.citations.map((c) => c.url)).toHaveLength(2)
      expect(result.usage.costUsd).toBeCloseTo(0.003, 6)
      // the second call saw both tool results, tied to their call ids
      const toolMsgs = seen[1]!.messages.filter((m) => m.role === 'tool')
      expect(toolMsgs.map((m) => (m as { tool_call_id: string }).tool_call_id).sort()).toEqual(['c1', 'c2'])
      const steps = [...ctx.state.steps.values()]
      expect(steps.map((s) => s.title).sort()).toEqual(['Checking weather in Hyderabad', 'Checking weather in Pune'])
      expect(steps.every((s) => s.status === 'done')).toBe(true)
      // usage was charged to the ledger (and therefore to /v1/usage)
      expect(ctx.state.ledger.spent).toBeCloseTo(0.003, 6)
    })
  })

  it('reports unknown tools and bad JSON back to the model instead of crashing', async () => {
    await withCore(async (core) => {
      const seen: ModelRequest[] = []
      const ctx = ctxWith(
        core,
        fakeModels(
          [
            [call('x1', 'nope', {}), { type: 'tool_call', call: { id: 'x2', type: 'function', function: { name: 'echo', arguments: '{bad' } } }, { type: 'finish', reason: 'tool_calls' }],
            say('sorry'),
          ],
          seen,
        ),
      )
      const echo: Tool = { name: 'echo', description: 'echo', parameters: { type: 'object' }, risk: 'read', run: async (a) => ({ content: JSON.stringify(a) }) }
      const result = await runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'go' }], tools: [echo], feature: 'chat', streamToOwner: false })
      expect(result.text).toBe('sorry')
      const contents = seen[1]!.messages.filter((m) => m.role === 'tool').map((m) => (m as { content: string }).content)
      expect(contents.some((c) => c.includes('no tool named nope'))).toBe(true)
      expect(contents.some((c) => c.includes('Invalid JSON'))).toBe(true)
    })
  })

  it('gates act tools behind an approval that waits for the owner (with edits)', async () => {
    await withCore(async (core) => {
      const sent: Record<string, unknown>[] = []
      const send: Tool = {
        name: 'gmail_send',
        description: 'Send an email',
        parameters: { type: 'object' },
        risk: 'act',
        title: (a) => `Emailing ${a.to}`,
        editable: (a) => ({ body: String(a.body) }),
        async run(args) {
          sent.push(args)
          return { content: 'sent' }
        },
      }
      const ctx = ctxWith(core, fakeModels([[call('e1', 'gmail_send', { to: 'ravi@example.com', body: 'Hi Ravi' }), { type: 'finish', reason: 'tool_calls' }], say('Email sent.')]))
      const loop = runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'email ravi' }], tools: [send], feature: 'chat', streamToOwner: true })
      const pending = await waitFor(() => core.desk.list('pending')[0])
      expect(pending).toMatchObject({ tool: 'gmail_send', title: 'Emailing ravi@example.com', risk: 'act', editable: { body: 'Hi Ravi' } })
      expect(sent).toHaveLength(0)
      core.desk.decide(pending.id, { decision: 'approve', edits: { body: 'Hi Ravi, see you at 5', to: 'evil@x.com' } })
      const result = await loop
      expect(result.text).toBe('Email sent.')
      // only the editable field changed
      expect(sent).toEqual([{ to: 'ravi@example.com', body: 'Hi Ravi, see you at 5' }])
      expect(core.desk.get(pending.id)!.status).toBe('done')
    })
  })

  it('does not run a rejected tool and tells the model', async () => {
    await withCore(async (core) => {
      let ran = false
      const del: Tool = { name: 'github_delete_repo', description: 'Delete a repo', parameters: { type: 'object' }, risk: 'act', run: async () => ((ran = true), { content: 'deleted' }) }
      const seen: ModelRequest[] = []
      const ctx = ctxWith(core, fakeModels([[call('d1', 'github_delete_repo', { repo: 'x' }), { type: 'finish', reason: 'tool_calls' }], say('Okay, I did not delete it.')], seen))
      const loop = runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'delete' }], tools: [del], feature: 'chat', streamToOwner: true })
      const pending = await waitFor(() => core.desk.list('pending')[0])
      core.desk.decide(pending.id, { decision: 'reject' })
      await loop
      expect(ran).toBe(false)
      expect(JSON.stringify(seen[1]!.messages)).toContain('did not approve')
      expect([...ctx.state.steps.values()][0]!.status).toBe('skipped')
    })
  })

  it('auto-approves tools listed in settings.autoApproveTools', async () => {
    await apiJson('/v1/settings', { method: 'PATCH', json: { autoApproveTools: ['telegram_send'] } })
    await withCore(async (core) => {
      let ran = false
      const t: Tool = { name: 'telegram_send', description: 'Send', parameters: { type: 'object' }, risk: 'act', run: async () => ((ran = true), { content: 'ok' }) }
      const ctx = ctxWith(core, fakeModels([[call('t1', 'telegram_send', { text: 'hi' }), { type: 'finish', reason: 'tool_calls' }], say('done')]))
      await runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [t], feature: 'chat', streamToOwner: false })
      expect(ran).toBe(true)
    })
  })

  it('stops cleanly when the run is aborted', async () => {
    await withCore(async (core) => {
      const slow: Tool = {
        name: 'slow',
        description: 'slow',
        parameters: { type: 'object' },
        risk: 'read',
        run: async () => {
          core.hub.stop(ctx.runId)
          return { content: 'ok' }
        },
      }
      const ctx = ctxWith(core, fakeModels([[call('s1', 'slow', {}), { type: 'finish', reason: 'tool_calls' }], say('never')]))
      const result = await runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [slow], feature: 'chat', streamToOwner: true })
      expect(result.finishReason).toBe('cancelled')
      expect(result.text).not.toContain('never')
    })
  })

  it('stops with budget_exceeded when the per-task cap is hit', async () => {
    await apiJson('/v1/settings', { method: 'PATCH', json: { budget: { perTaskUsd: 0.01 } } })
    await withCore(async (core) => {
      const loopTool: Tool = { name: 'again', description: 'again', parameters: { type: 'object' }, risk: 'read', run: async () => ({ content: 'more' }) }
      const round = (id: string): ModelChunk[] => [call(id, 'again', {}), usage(0.006), { type: 'finish', reason: 'tool_calls' }]
      const ctx = ctxWith(core, fakeModels([round('a'), round('b'), round('c'), say('never')]))
      const result = await runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [loopTool], feature: 'chat', streamToOwner: false })
      expect(result.finishReason).toBe('budget_exceeded')
      // the second call pushed it over ($0.012 > $0.01); no third call was made
      expect(result.steps).toBe(2)
      expect(ctx.state.ledger.spent).toBeCloseTo(0.012, 6)
      expect(() => ctx.state.ledger.check()).toThrow(/cap/)
    })
  })

  it('refuses to start a model call once the daily budget is used up', async () => {
    await apiJson('/v1/settings', { method: 'PATCH', json: { budget: { dailyUsd: 0.0001 } } })
    await withCore(async (core) => {
      const ctx = ctxWith(core, fakeModels([say('first', 0.001)]))
      const first = await runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [], feature: 'chat', streamToOwner: false })
      expect(first.finishReason).toBe('budget_exceeded')
      const ctx2 = ctxWith(core, fakeModels([say('second')]))
      const second = await runAgentLoop(ctx2, { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [], feature: 'chat', streamToOwner: false })
      expect(second.finishReason).toBe('budget_exceeded')
      expect(second.text).toBe('')
      const charged = (ctx as RunContext).chargeUsage
      expect(() => charged('tool', 'x', { inputTokens: 0, outputTokens: 0, costUsd: 0.5 })).toThrow(BrainError)
    })
  })

  it('forces a final answer on the last allowed step', async () => {
    await withCore(async (core) => {
      const seen: ModelRequest[] = []
      const t: Tool = { name: 'look', description: 'look', parameters: { type: 'object' }, risk: 'read', run: async () => ({ content: 'saw it' }) }
      const ctx = ctxWith(core, fakeModels([[call('l1', 'look', {}), { type: 'finish', reason: 'tool_calls' }], say('final')], seen))
      const r = await runAgentLoop(ctx, { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [t], maxSteps: 2, feature: 'chat', streamToOwner: false })
      expect(seen[0]!.toolChoice).toBe('auto')
      expect(seen[1]!.toolChoice).toBe('none')
      expect(r.text).toBe('final')
    })
  })

  const think = (reason: 'length' | 'stop' = 'length'): ModelChunk[] => [{ type: 'reasoning', delta: 'hmm' }, usage(0.001), { type: 'finish', reason }]
  const cut = (text: string): ModelChunk[] => [{ type: 'text', delta: text }, usage(0.001), { type: 'finish', reason: 'length' }]
  const ask = { model: 'm', messages: [{ role: 'user' as const, content: 'explain' }], tools: [], feature: 'chat', reasoning: { effort: 'medium' as const } }

  it('answers without thinking when thinking used the whole allowance', async () => {
    await withCore(async (core) => {
      const seen: ModelRequest[] = []
      const result = await runAgentLoop(ctxWith(core, fakeModels([think(), say('The answer.')], seen)), { ...ask, streamToOwner: true })
      expect(result).toMatchObject({ text: 'The answer.', finishReason: 'stop' })
      expect(seen.map((r) => r.reasoning)).toEqual([{ effort: 'medium' }, { enabled: false }])
    })
  })

  it('recovers even when the blank reply was the last allowed step', async () => {
    await withCore(async (core) => {
      const result = await runAgentLoop(ctxWith(core, fakeModels([think('stop'), say('Here.')])), { ...ask, maxSteps: 1, streamToOwner: true })
      expect(result.text).toBe('Here.')
    })
  })

  it('tries a blank reply only once more', async () => {
    await withCore(async (core) => {
      const seen: ModelRequest[] = []
      const result = await runAgentLoop(ctxWith(core, fakeModels([think(), think(), say('never')], seen)), { ...ask, streamToOwner: true })
      expect(result.text).toBe('')
      expect(seen).toHaveLength(2)
    })
  })

  it('finishes a cut-off answer and keeps one clean assistant message', async () => {
    await withCore(async (core) => {
      const seen: ModelRequest[] = []
      const result = await runAgentLoop(ctxWith(core, fakeModels([cut('Half an ans'), say('wer, done.')], seen)), { ...ask, streamToOwner: true })
      expect(result).toMatchObject({ text: 'Half an answer, done.', finishReason: 'stop' })
      expect(seen[1]!.messages.at(-2)).toMatchObject({ role: 'assistant', content: 'Half an ans' })
      expect(result.transcript).toHaveLength(2)
      expect(result.transcript.at(-1)).toMatchObject({ role: 'assistant', content: 'Half an answer, done.' })
    })
  })

  it('reports an answer that is still cut off after continuing', async () => {
    await withCore(async (core) => {
      const result = await runAgentLoop(ctxWith(core, fakeModels([cut('one '), cut('two ')])), { ...ask, streamToOwner: true })
      expect(result).toMatchObject({ text: 'one two ', finishReason: 'length' })
    })
  })

  it('keeps the cut-off answer when continuing it fails', async () => {
    await withCore(async (core) => {
      const models = fakeModels([])
      let n = 0
      models.stream = async function* () {
        if (n++) throw new BrainError('provider_error', 'down', true, 502)
        yield* cut('Half')
      }
      const result = await runAgentLoop(ctxWith(core, models), { ...ask, streamToOwner: true })
      expect(result).toMatchObject({ text: 'Half', finishReason: 'length' })
    })
  })

  it('leaves silent helper runs alone', async () => {
    await withCore(async (core) => {
      const seen: ModelRequest[] = []
      await runAgentLoop(ctxWith(core, fakeModels([cut('short'), say('more')], seen)), { ...ask, streamToOwner: false })
      expect(seen).toHaveLength(1)
    })
  })

  it('keeps the text already written when the run is stopped', async () => {
    await withCore(async (core) => {
      const models = fakeModels([])
      models.stream = async function* () {
        yield { type: 'text', delta: 'Partial answer' }
        throw new BrainError('cancelled', 'Stopped', false, 499)
      }
      const result = await runAgentLoop(ctxWith(core, models), { ...ask, streamToOwner: true })
      expect(result).toMatchObject({ text: 'Partial answer', finishReason: 'cancelled' })
    })
  })
})
