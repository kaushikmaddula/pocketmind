/**
 * Opt-in live proof against real OpenRouter (costs a fraction of a cent):
 *   LIVE=1 npx vitest run test/core/live.test.ts      (key from brain/.dev.vars)
 * Skipped when the key isn't set.
 */
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import type { Tool } from '../../src/contracts'
import { runAgentLoop } from '../../src/core/api'
import type { CoreRunContext } from '../../src/core/core'
import { GENERATION_MODEL as MODEL } from '../../src/core/generation'
import { OpenRouterClient } from '../../src/core/models'
import { chargingClient } from '../../src/core/usage'
import { withCore } from './helpers'

const key = (env as unknown as { LIVE_OPENROUTER_KEY?: string }).LIVE_OPENROUTER_KEY ?? ''

describe.skipIf(!key)('live OpenRouter', () => {
  it('still answers when thinking has almost no room', async () => {
    await withCore(async (core) => {
      const base = core.createRun({}) as CoreRunContext
      const ctx = Object.create(base, { models: { value: chargingClient(new OpenRouterClient({ apiKey: key }), base.state.ledger) } }) as CoreRunContext
      const result = await runAgentLoop(ctx, {
        model: MODEL, messages: [{ role: 'user', content: 'Which is larger, 17 × 23 or 19 × 21? Reply in one sentence.' }],
        tools: [], feature: 'chat', streamToOwner: true, maxTokens: 100, reasoning: { effort: 'high' },
      })
      expect(result.text.trim()).not.toBe('')
    })
  }, 60_000)

  it.each([
    [MODEL, undefined],
    // reasoning models need their reasoning_details passed back on tool rounds
    [MODEL, { effort: 'low' as const }],
  ])('runs a real tool-calling loop with real cost (%s)', async (model, reasoning) => {
    await withCore(async (core) => {
      const base = core.createRun({}) as CoreRunContext
      const models = new OpenRouterClient({ apiKey: key })
      const ctx = Object.create(base, { models: { value: chargingClient(models, base.state.ledger) } }) as CoreRunContext
      const calls: unknown[] = []
      const rate: Tool = {
        name: 'get_exchange_rate',
        description: 'Returns the current exchange rate between two currencies.',
        parameters: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
        risk: 'read',
        title: (a) => `Checking ${a.from}→${a.to}`,
        async run(args) {
          calls.push(args)
          return { content: JSON.stringify({ from: args.from, to: args.to, rate: 88.25, asOf: '2026-10-16' }) }
        },
      }
      const result = await runAgentLoop(ctx, {
        model,
        reasoning,
        messages: [
          { role: 'system', content: 'Use tools for any live number. Answer in one sentence.' },
          { role: 'user', content: 'How many rupees is 120 US dollars right now?' },
        ],
        tools: [rate],
        feature: 'live-test',
        streamToOwner: false,
      })
      console.log('LIVE loop:', model, JSON.stringify({ text: result.text, steps: result.steps, model: result.model, usage: result.usage, calls }))
      expect(calls.length).toBeGreaterThanOrEqual(1)
      expect(result.steps).toBeGreaterThanOrEqual(2)
      expect(result.text).toMatch(/10[,.]?590/)
      expect(result.usage.costUsd).toBeGreaterThan(0)
    })
  }, 60_000)

  it('returns structured JSON', async () => {
    const models = new OpenRouterClient({ apiKey: key })
    const out = await models.json<{ city: string; state: string }>({
      model: MODEL,
      messages: [{ role: 'user', content: 'Which Indian city is the capital of Telangana? Give city and state.' }],
      feature: 'live-test',
      responseSchema: {
        name: 'place',
        schema: { type: 'object', properties: { city: { type: 'string' }, state: { type: 'string' } }, required: ['city', 'state'], additionalProperties: false },
      },
    })
    console.log('LIVE json:', JSON.stringify(out))
    expect(out.city).toMatch(/Hyderabad/i)
  }, 60_000)
})
