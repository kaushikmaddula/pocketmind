/**
 * Core with real modules plugged in through the contracts only: a harness that plans tools + verification,
 * a tools module, a module route and module migrations.
 */
import { GENERATION_MODEL } from '../../src/core/generation'
import { afterAll, describe, expect, it } from 'vitest'
import type { BrainEvent, Message } from '../../../shared/protocol'
import type { AgentsModule, BrainModule, HarnessModule } from '../../src/contracts'
import { overrideBrainDeps } from '../../src/core/brain'
import { api, apiJson, fakeOpenRouter, idle, readEvents, textOf, textReply, toolCallReply } from './helpers'

const afterTurnSeen: string[] = []

const harness: HarnessModule = {
  name: 'harness',
  migrations: ['CREATE TABLE IF NOT EXISTS harness_notes (id TEXT PRIMARY KEY, text TEXT)'],
  routes: [{ method: 'GET', path: '/v1/profile', handler: () => Response.json({ markdown: 'Kaushik, Hyderabad', updatedAt: 0, interviewDone: false }) }],
  defaultSettings: { ownerName: 'Kaushik' },
  hooks: {
    async planTurn(input, ctx) {
      return {
        model: GENERATION_MODEL,
        fallbacks: [],
        effort: 'balanced',
        system: [{ role: 'system', content: `You help ${ctx.settings().ownerName}.` }],
        tools: ['get_time'],
        verify: input.userText.includes('verify'),
        reason: 'needs the time',
        taskType: 'chat',
      }
    },
    async verify(_input, _plan, draft) {
      return { ok: false, issues: ['missing timezone'], revised: `${draft.text} (IST)` }
    },
    async afterTurn(result, ctx) {
      afterTurnSeen.push(result.assistantMessage.text)
      ctx.emit({ type: 'memory', note: 'Learned nothing new', added: 0, updated: 0, removed: 0 })
    },
    async summarize(messages) {
      return messages.map((m) => m.text).join(' / ')
    },
  },
}

const tools: BrainModule = {
  name: 'tools',
  migrations: [],
  routes: [],
  tools: () => [
    {
      name: 'get_time',
      description: 'Current time',
      parameters: { type: 'object', properties: {} },
      risk: 'read',
      title: () => 'Checking the time',
      run: async () => ({ content: '2026-10-16T19:30:00+05:30', display: '7:30 PM IST' }),
    },
    { name: 'hidden', description: 'x', parameters: {}, risk: 'read', available: () => false, run: async () => ({ content: '' }) },
  ],
}

const agents: AgentsModule = {
  name: 'agents',
  migrations: [],
  routes: [],
  hooks: {
    runAgent: async () => {
      throw new Error('unused')
    },
    runDelegated: async () => {
      throw new Error('unused')
    },
  },
}

overrideBrainDeps({ modules: [harness, tools, agents], harness, agents })
afterAll(() => overrideBrainDeps(undefined))

describe('core + modules via contracts', () => {
  it('serves module routes and merges module default settings', async () => {
    expect(await apiJson('/v1/profile')).toMatchObject({ markdown: 'Kaushik, Hyderabad' })
    expect((await apiJson<{ ownerName: string }>('/v1/settings')).ownerName).toBe('Kaushik')
  })

  it('runs planned tools, verification and afterTurn inside a chat turn', async () => {
    const fake = fakeOpenRouter(
      { chunks: toolCallReply([{ id: 't1', name: 'get_time', args: {} }]) },
      { chunks: textReply('It is 7:30 PM') },
    )
    try {
      const events = await readEvents(await api('/v1/chat', { method: 'POST', json: { text: 'what time is it? verify' } }))
      // only available tools are offered
      expect(fake.requests[0]!.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(['get_time'])
      expect(fake.requests[0]!.messages[0]).toEqual({ role: 'system', content: 'You help Kaushik.' })
      const steps = events.filter((e) => e.event.type === 'step').map((e) => (e.event as Extract<BrainEvent, { type: 'step' }>).step)
      expect(steps.some((s) => s.kind === 'tool' && s.title === 'Checking the time' && s.status === 'done' && s.detail === '7:30 PM IST')).toBe(true)
      expect(steps.some((s) => s.kind === 'check' && s.status === 'done')).toBe(true)
      expect(events.some((e) => e.event.type === 'replace')).toBe(true)
      expect(textOf(events)).toBe('It is 7:30 PM (IST)')
      const done = events.find((e) => e.event.type === 'done')!.event as { message: Message }
      expect(done.message.text).toBe('It is 7:30 PM (IST)')
      expect(done.message.steps!.map((s) => s.kind)).toEqual(expect.arrayContaining(['route', 'tool', 'check']))
      // afterTurn ran and its event reached the still-open stream
      expect(events.some((e) => e.event.type === 'memory')).toBe(true)
      expect(afterTurnSeen).toEqual(['It is 7:30 PM (IST)'])
    } finally {
      await idle()
      fake.restore()
    }
  })
})
