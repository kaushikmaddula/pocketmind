import { describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => (await import('./helpers/core')).fakeCore)

import type { Assistant } from '../../../shared/protocol'
import type { Tool } from '../../src/contracts'
import { agents } from '../../src/agents'
import { BUILT_IN_ASSISTANTS } from '../../src/agents/builtins'
import { ensureBuiltIns, getAssistant, v1ModelToOpenRouter } from '../../src/agents/assistants'
import { normalizePhone } from '../../src/agents/device'
import { call, fakeRoute, fakeRun, migratedDb } from './helpers/fakes'

const routes = agents.routes

describe('assistants', () => {
  it('seeds 11 built-ins: the 6 v1 personas word for word plus 5 tool-using ones', async () => {
    const rc = fakeRoute()
    const { assistants } = (await (await call(routes, rc, 'GET', '/v1/assistants')).json()) as { assistants: Assistant[] }
    expect(assistants.map((a) => a.name)).toEqual(['Coder', 'Translator', 'Editor', 'Tutor', 'Brainstormer', 'Summarizer', 'Researcher', 'Dev Lead', 'Shopper', 'Planner', 'Money'])
    expect(assistants.every((a) => a.builtIn)).toBe(true)
    const coder = assistants.find((a) => a.id === 'builtin-coder')
    expect(coder?.instructions.startsWith('You are a senior software engineer pairing with the user.')).toBe(true)
    expect(assistants.find((a) => a.id === 'builtin-dev-lead')?.tools).toContain('dev_cockpit')
  })

  it('refreshes built-in content on definition changes but keeps the owner’s model choice', () => {
    const db = migratedDb()
    ensureBuiltIns(db)
    db.run(`UPDATE assistants SET instructions = 'old', model = 'openai/gpt-5-mini' WHERE id = 'builtin-editor'`)
    // a fresh isolate (new seed pass)
    ensureBuiltIns({ ...db })
    const editor = getAssistant(db, 'builtin-editor')
    expect(editor?.instructions).toBe(BUILT_IN_ASSISTANTS.find((a) => a.id === 'builtin-editor')?.instructions)
    expect(editor?.model).toBe('openai/gpt-5-mini')
  })

  it('CRUD for the owner’s own assistants; built-ins are protected', async () => {
    const rc = fakeRoute()
    const created = (await (await call(routes, rc, 'POST', '/v1/assistants', { name: 'GST helper', emoji: '🧾', instructions: 'Answer GST questions for a small shop in Telangana.', tools: ['web_search'] })).json()) as Assistant
    expect(created).toMatchObject({ name: 'GST helper', model: 'auto', memory: true, tools: ['web_search'] })
    const patched = (await (await call(routes, rc, 'PATCH', `/v1/assistants/${created.id}`, { model: 'anthropic/claude-haiku-5.5', memory: false })).json()) as Assistant
    expect(patched).toMatchObject({ model: 'anthropic/claude-haiku-5.5', memory: false })
    expect((await call(routes, rc, 'PATCH', '/v1/assistants/builtin-coder', { instructions: 'x' })).status).toBe(400)
    expect((await call(routes, rc, 'PATCH', '/v1/assistants/builtin-coder', { model: 'openai/gpt-5.1-codex' })).status).toBe(200)
    expect((await call(routes, rc, 'DELETE', '/v1/assistants/builtin-coder')).status).toBe(400)
    expect((await call(routes, rc, 'DELETE', `/v1/assistants/${created.id}`)).status).toBe(200)
    expect((await call(routes, rc, 'POST', '/v1/assistants', { name: 'x' })).status).toBe(400)
    expect((await call(routes, rc, 'PATCH', '/v1/assistants/nope', {})).status).toBe(404)
  })

  it('projects CRUD', async () => {
    const rc = fakeRoute()
    const p = (await (await call(routes, rc, 'POST', '/v1/projects', { name: 'Car app', emoji: '🚗', instructions: 'Expo + Supabase' })).json()) as { id: string }
    const list = (await (await call(routes, rc, 'GET', '/v1/projects')).json()) as { projects: { name: string }[] }
    expect(list.projects[0]?.name).toBe('Car app')
    const patched = (await (await call(routes, rc, 'PATCH', `/v1/projects/${p.id}`, { instructions: null })).json()) as { instructions?: string; emoji?: string }
    expect(patched.instructions).toBeUndefined()
    expect(patched.emoji).toBe('🚗')
    expect((await call(routes, rc, 'DELETE', `/v1/projects/${p.id}`)).status).toBe(200)
    expect((await call(routes, rc, 'DELETE', `/v1/projects/${p.id}`)).status).toBe(404)
  })

  it('imports v1 assistants from a web backup (skipping built-ins, mapping model keys)', async () => {
    const rc = fakeRoute()
    const backup = {
      app: 'pocketmind',
      version: 1,
      assistants: [
        { id: 'a1', name: 'Recipe bot', emoji: '🍛', instructions: 'Indian vegetarian recipes', modelKey: 'openrouter:google/gemini-2.5-flash', memoryEnabled: false, webSearch: true, createdAt: 1, updatedAt: 2 },
        { id: 'builtin-coder', name: 'Coder', emoji: 'x', instructions: 'x', memoryEnabled: true, builtIn: true },
        { id: 'a2', name: 'Bad' },
      ],
    }
    expect(await agents.onImport?.(backup, rc)).toEqual({ assistants: 1 })
    expect(getAssistant(rc.db, 'a1')).toMatchObject({ model: 'google/gemini-2.5-flash', memory: false, tools: ['web_search', 'web_fetch'], emoji: '🍛' })
    expect(getAssistant(rc.db, 'builtin-coder')?.emoji).toBe('🧑‍💻')
    expect(v1ModelToOpenRouter('openai:gpt-5.1')).toBe('openai/gpt-5.1')
    expect(v1ModelToOpenRouter('xai:grok-4.3')).toBe('x-ai/grok-4.3')
    expect(v1ModelToOpenRouter(undefined)).toBe('auto')
  })
})

describe('device actions', () => {
  const tools = agents.tools?.({} as never) ?? []
  const get = (n: string) => tools.find((t) => t.name === n) as Tool

  it('labels risk correctly: drafts/acts need the phone tap, read ones are harmless', () => {
    const risk = Object.fromEntries(tools.filter((t) => !['spawn_agents', 'deep_research', 'create_schedule', 'list_tasks'].includes(t.name)).map((t) => [t.name, t.risk]))
    expect(risk).toEqual({
      create_reminder: 'draft',
      add_calendar_event: 'draft',
      run_shortcut: 'act',
      open_url: 'read',
      draft_whatsapp: 'draft',
      draft_sms: 'draft',
      call_phone: 'act',
      compose_email_on_phone: 'draft',
      copy_to_clipboard: 'read',
      set_alarm: 'draft',
    })
  })

  it('normalises Indian phone numbers', () => {
    expect(normalizePhone('98480 22338')).toBe('+919848022338')
    expect(normalizePhone('+1 (415) 555-0100')).toBe('+14155550100')
    expect(normalizePhone('919848022338')).toBe('+919848022338')
    expect(normalizePhone('09848022338')).toBe('+919848022338')
    expect(normalizePhone('123')).toBeUndefined()
  })

  it('queues the right DeviceAction with local times converted to epoch ms', async () => {
    const ctx = fakeRun()
    const r = await get('create_reminder').run({ title: 'Pay electricity bill', due: '2026-10-18T09:00' }, ctx)
    expect(ctx.deviceActions[0]).toEqual({ kind: 'reminder', title: 'Reminder: Pay electricity bill (Sun 18 Oct 2026, 09:00)', params: { title: 'Pay electricity bill', dueAt: Date.UTC(2026, 9, 18, 3, 30) } })
    expect(r.content).toMatch(/tap to confirm/)
    await get('draft_whatsapp').run({ phone: '9848022338', text: 'Running 10 min late' }, ctx)
    expect(ctx.deviceActions[1]).toMatchObject({ kind: 'whatsapp', params: { phone: '+919848022338', text: 'Running 10 min late' } })
    await get('add_calendar_event').run({ title: 'Dentist', start: '2026-10-20T17:00' }, ctx)
    expect(ctx.deviceActions[2]?.params).toMatchObject({ startAt: Date.UTC(2026, 9, 20, 11, 30), endAt: Date.UTC(2026, 9, 20, 12, 30) })
  })

  it('maps phone results back for the model', async () => {
    const done = fakeRun({ device: () => ({ status: 'done' }) })
    expect((await get('set_alarm').run({ time: '06:30', label: 'Gym' }, done)).content).toMatch(/^Done on the owner's phone/)
    const dismissed = fakeRun({ device: () => ({ status: 'dismissed' }) })
    expect((await get('call_phone').run({ phone: '9848022338' }, dismissed)).content).toMatch(/dismissed/)
    const failed = fakeRun({ device: () => ({ status: 'failed', detail: 'Shortcut not found' }) })
    const r = await get('run_shortcut').run({ name: 'Log water' }, failed)
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/Shortcut not found/)
  })

  it('rejects bad arguments without bothering the phone', async () => {
    const ctx = fakeRun()
    expect((await get('open_url').run({ url: 'javascript:alert(1)' }, ctx)).isError).toBe(true)
    expect((await get('draft_sms').run({ phone: 'abc', text: 'hi' }, ctx)).isError).toBe(true)
    expect((await get('compose_email_on_phone').run({ to: 'not-an-email', subject: 's', body: 'b' }, ctx)).isError).toBe(true)
    expect((await get('set_alarm').run({ time: 'tomorrow morning' }, ctx)).isError).toBe(true)
    expect(ctx.deviceActions).toHaveLength(0)
  })
})
