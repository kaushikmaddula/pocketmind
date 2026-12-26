import { GENERATION_MODEL } from '../../src/core/generation'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => (await import('./helpers/core')).fakeCore)

import type { ModelRequest, Tool } from '../../src/contracts'
import { agents } from '../../src/agents'
import { setHarnessHooks } from '../../src/agents/lib/harness'
import { setSelfFetch } from '../../src/agents/lib/self'
import { BRIEFING_SCHEDULE_ID, TIMER_PREFIX, getSchedule, isNewMatch, syncBriefingSchedule } from '../../src/agents/schedules'
import { getTask, insertTask, reapInterrupted } from '../../src/agents/tasks'
import { latestBriefing } from '../../src/agents/briefing'
import type { HarnessHooks } from '../../src/contracts'
import { FakeModels, call, fakeRoute, memMessages, result, testSettings, usage, viaLoop } from './helpers/fakes'

const routes = agents.routes
const NOW = Date.UTC(2026, 9, 16, 4, 30) // Fri 16 Oct 2026 10:00 IST
const clock = () => new Date(NOW)

function researchModels() {
  return new FakeModels((r: ModelRequest) => {
    if (r.responseSchema?.name === 'research_plan') return { json: { questions: [{ question: 'a', why: '' }, { question: 'b', why: '' }, { question: 'c', why: '' }], answerShape: '' } }
    if (r.responseSchema?.name === 'research_check') return { json: { ok: true, issues: [], revised: '' } }
    if (r.feature === 'agent:researcher' && !r.messages.some((m) => m.role === 'tool')) return result('', { model: r.model, toolCalls: [{ id: 't', type: 'function', function: { name: 'web_search', arguments: '{}' } }] })
    if (r.feature === 'agent:researcher') return result('- finding (https://src.example/1)', { model: r.model, usage: usage(0.004) })
    return result('Final cited report [1]', { model: r.model, usage: usage(0.01) })
  })
}

afterEach(() => {
  setSelfFetch(undefined)
  setHarnessHooks(undefined)
})

describe('tasks', () => {
  it('POST /v1/tasks runs research in the background, saves steps + result, posts to the chat, notifies', async () => {
    const rc = fakeRoute({ models: researchModels(), now: clock, tools: [{
      name: 'web_search', description: 'Exa', parameters: {}, risk: 'read',
      run: async () => ({ content: 'a finding', citations: [{ url: 'https://src.example/1' }] }),
    }] })
    const res = await call(routes, rc, 'POST', '/v1/tasks', { kind: 'research', prompt: 'Best broadband in Hyderabad?', depth: 'quick', conversationId: 'conv-9' })
    expect(res.status).toBe(201)
    const created = (await res.json()) as { id: string; status: string }
    expect(created.status).toBe('running')
    await rc.settle()
    const t = getTask(rc.db, created.id)
    expect(t?.status).toBe('done')
    expect(t?.result).toBe('Final cited report [1]')
    expect(t?.citations?.[0]?.url).toBe('https://src.example/1')
    expect(t?.costUsd).toBeGreaterThan(0)
    expect(t?.steps.some((s) => s.kind === 'plan' && s.status === 'done')).toBe(true)
    expect(t?.steps.filter((s) => s.name === 'researcher')).toHaveLength(1) // Quick research uses one public query
    // result appended to the conversation
    const posted = memMessages.find((m) => m.conversationId === 'conv-9')
    expect(posted?.text).toMatch(/^\*\*Research report:\*\* Best broadband/)
    const run = rc.runs[0]
    expect(run?.taskId).toBe(created.id)
    expect(run?.notifications[0]?.title).toMatch(/^Done: Best broadband/)
    expect(run?.notifications[0]?.data?.taskId).toBe(created.id)
    expect(run?.events.at(-1)?.type).toBe('done')
    // list + get + events
    const list = (await (await call(routes, rc, 'GET', '/v1/tasks?status=done')).json()) as { tasks: { id: string }[] }
    expect(list.tasks.map((x) => x.id)).toContain(created.id)
    const one = (await (await call(routes, rc, 'GET', `/v1/tasks/${created.id}`)).json()) as { task: { id: string; runId?: string } }
    expect(one.task.id).toBe(created.id)
    expect('options' in one.task).toBe(false)
    await call(routes, rc, 'GET', `/v1/tasks/${created.id}/events?after=3`)
    expect(rc.sseCalls).toEqual([{ runId: run?.runId, after: 3 }])
  })

  it('validates the body', async () => {
    const rc = fakeRoute()
    expect((await call(routes, rc, 'POST', '/v1/tasks', { kind: 'nope', prompt: 'x' })).status).toBe(400)
    expect((await call(routes, rc, 'POST', '/v1/tasks', { kind: 'research' })).status).toBe(400)
    expect((await call(routes, rc, 'POST', '/v1/tasks', { kind: 'agent', prompt: 'x', assistantId: 'missing' })).status).toBe(400)
    expect((await call(routes, rc, 'GET', '/v1/tasks/nope')).status).toBe(404)
  })

  it('cancel aborts a running task', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const models = new FakeModels(async (r) => {
      await gate
      if (r.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      return result('late')
    })
    const rc = fakeRoute({ models })
    const created = (await (await call(routes, rc, 'POST', '/v1/tasks', { kind: 'agent', prompt: 'long job', notify: false })).json()) as { id: string }
    const c = (await (await call(routes, rc, 'POST', `/v1/tasks/${created.id}/cancel`)).json()) as { cancelled: boolean }
    expect(c.cancelled).toBe(true)
    release()
    await rc.settle()
    expect(getTask(rc.db, created.id)?.status).toBe('cancelled')
  })

  it('agent tasks fail cleanly and notify', async () => {
    const rc = fakeRoute({ models: new FakeModels(() => { throw new Error('provider exploded') }) })
    const created = (await (await call(routes, rc, 'POST', '/v1/tasks', { kind: 'agent', prompt: 'x' })).json()) as { id: string }
    await rc.settle()
    const t = getTask(rc.db, created.id)
    expect(t?.status).toBe('error')
    expect(t?.error).toMatch(/provider exploded/)
    expect(rc.runs[0]?.notifications[0]?.title).toMatch(/^Failed/)
  })

  it('reaps tasks left running by a restart', () => {
    const rc = fakeRoute()
    const t = insertTask(rc.db, { kind: 'research', title: 't', prompt: 'p' }, NOW - 10 * 60_000)
    rc.db.run(`UPDATE tasks SET status = 'running' WHERE id = ?`, t.id)
    reapInterrupted(rc.db, NOW)
    expect(getTask(rc.db, t.id)?.status).toBe('error')
    expect(getTask(rc.db, t.id)?.error).toMatch(/Interrupted/)
  })
})

describe('schedules', () => {
  it('creates with a valid cron, arms agents:schedule:<id> at the next IST run', async () => {
    const rc = fakeRoute({ now: clock })
    const res = await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '30 7 * * *', prompt: 'Summarise AI news' })
    expect(res.status).toBe(201)
    const s = (await res.json()) as { id: string; nextRunAt: number; title: string }
    expect(s.nextRunAt).toBe(Date.UTC(2026, 9, 17, 2, 0)) // 07:30 IST on the 17th
    expect(rc.timerMap.get(TIMER_PREFIX + s.id)).toBe(s.nextRunAt)
    expect(s.title).toBe('Summarise AI news')
  })

  it('rejects bad input', async () => {
    const rc = fakeRoute({ now: clock })
    expect((await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '61 * * * *', prompt: 'x' })).status).toBe(400)
    expect((await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '0 0 31 2 *', prompt: 'x' })).status).toBe(400)
    expect((await call(routes, rc, 'POST', '/v1/schedules', { kind: 'watch', cron: '0 * * * *', prompt: 'x' })).status).toBe(400)
    expect((await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '0 * * * *' })).status).toBe(400)
  })

  it('preview returns the next 3 runs in IST', async () => {
    const rc = fakeRoute({ now: clock })
    const body = (await (await call(routes, rc, 'GET', '/v1/schedules/preview?cron=0%209%20*%20*%201-5')).json()) as { description: string; next: { local: string }[] }
    expect(body.description).toBe('Weekdays at 09:00')
    expect(body.next.map((n) => n.local)).toEqual(['Mon 19 Oct 2026, 09:00', 'Tue 20 Oct 2026, 09:00', 'Wed 21 Oct 2026, 09:00'])
  })

  it('timer fire → re-arms first, runs as a task, notifies', async () => {
    let now = NOW
    const rc = fakeRoute({ now: () => new Date(now), models: new FakeModels((r) => result(`news digest via ${r.model}`)) })
    const s = (await (await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '30 7 * * *', prompt: 'AI news' })).json()) as { id: string; nextRunAt: number }
    now = s.nextRunAt
    await agents.onTimer?.(`schedule:${s.id}`, rc)
    // next one is a day later
    expect(rc.timerMap.get(TIMER_PREFIX + s.id)).toBe(s.nextRunAt + 86_400_000)
    await rc.settle()
    const after = getSchedule(rc.db, s.id)
    expect(after?.lastRunAt).toBe(now)
    expect(after?.lastResult).toMatch(/news digest/)
    expect(rc.runs[0]?.notifications).toHaveLength(1)
    const tasks = (await (await call(routes, rc, 'GET', '/v1/tasks')).json()) as { tasks: { kind: string; scheduleId: string }[] }
    expect(tasks.tasks[0]).toMatchObject({ kind: 'schedule', scheduleId: s.id })
  })

  it('disabled or deleted schedules clear their timer and do not run', async () => {
    const rc = fakeRoute({ now: clock })
    const s = (await (await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '0 * * * *', prompt: 'x' })).json()) as { id: string }
    const p = (await (await call(routes, rc, 'PATCH', `/v1/schedules/${s.id}`, { enabled: false })).json()) as { enabled: boolean; nextRunAt?: number }
    expect(p.enabled).toBe(false)
    expect(p.nextRunAt).toBeUndefined()
    expect(rc.timerMap.has(TIMER_PREFIX + s.id)).toBe(false)
    await agents.onTimer?.(`schedule:${s.id}`, rc)
    expect(rc.runs).toHaveLength(0)
    await call(routes, rc, 'PATCH', `/v1/schedules/${s.id}`, { enabled: true, cron: '15 8 * * *' })
    expect(rc.timerMap.get(TIMER_PREFIX + s.id)).toBe(Date.UTC(2026, 9, 17, 2, 45))
    expect((await call(routes, rc, 'DELETE', `/v1/schedules/${s.id}`)).status).toBe(200)
    expect(rc.timerMap.size).toBe(0)
  })

  it('GET /v1/schedules re-arms schedules whose timer went missing', async () => {
    const rc = fakeRoute({ now: clock })
    const s = (await (await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '0 * * * *', prompt: 'x' })).json()) as { id: string }
    rc.timerMap.clear()
    await call(routes, rc, 'GET', '/v1/schedules')
    expect(rc.timerMap.has(TIMER_PREFIX + s.id)).toBe(true)
  })

  it('watch: notifies once per new match, stays quiet on repeats, re-alerts after it clears', async () => {
    const observations = ['₹71,999', '₹68,999', '₹68,999', '₹74,000', '₹68,999']
    let i = 0
    const models = new FakeModels((r) => {
      if (r.responseSchema?.name === 'watch_check') {
        const obs = String(r.messages.at(-1)?.content).split('Observation')[1] ?? ''
        const price = /₹([\d,]+)/.exec(obs)?.[1] ?? ''
        const met = Number(price.replace(/,/g, '')) < 70000
        return { json: { met, summary: `Lowest price ₹${price}`, key: `price=${price}` } }
      }
      return result(`Amazon.in lists it at ${observations[i] ?? ''} (https://amazon.in/dp/x)`, { model: r.model })
    })
    const rc = fakeRoute({ now: clock, models })
    const s = (await (await call(routes, rc, 'POST', '/v1/schedules', { kind: 'watch', cron: '0 */6 * * *', prompt: 'Check iPhone 17 256GB price on Amazon.in', condition: 'below ₹70,000' })).json()) as { id: string }
    const notified: boolean[] = []
    for (i = 0; i < observations.length; i++) {
      const before = rc.runs.length
      await call(routes, rc, 'POST', `/v1/schedules/${s.id}/run`)
      await rc.settle()
      notified.push((rc.runs[before]?.notifications.length ?? 0) > 0)
    }
    expect(notified).toEqual([false, true, false, false, true])
    expect(getSchedule(rc.db, s.id)?.lastResult).toMatch(/^\*\*Condition met:\*\* Lowest price ₹68,999/)
  })

  it('isNewMatch normalises keys', () => {
    expect(isNewMatch({ met: true, summary: '', key: 'Price = 100' }, 'price=100')).toBe(false)
    expect(isNewMatch({ met: true, summary: '', key: 'price=99' }, 'price=100')).toBe(true)
    expect(isNewMatch({ met: false, summary: '', key: 'x' }, undefined)).toBe(false)
  })

  it('briefing schedule follows settings.briefing', async () => {
    const rc = fakeRoute({ now: clock, settings: testSettings({ briefing: { enabled: true, time: '06:45', sections: [] } }) })
    syncBriefingSchedule(rc)
    const b = getSchedule(rc.db, BRIEFING_SCHEDULE_ID)
    expect(b?.cron).toBe('45 6 * * *')
    expect(b?.kind).toBe('briefing')
    expect(rc.timerMap.get(TIMER_PREFIX + BRIEFING_SCHEDULE_ID)).toBe(Date.UTC(2026, 9, 17, 1, 15))
    rc.updateSettings({ briefing: { enabled: false, time: '06:45', sections: [] } })
    syncBriefingSchedule(rc)
    expect(getSchedule(rc.db, BRIEFING_SCHEDULE_ID)?.enabled).toBe(false)
    expect(rc.timerMap.has(TIMER_PREFIX + BRIEFING_SCHEDULE_ID)).toBe(false)
  })

  it('briefing run: gathers, writes with the harness context and tools, stores, serves GET /v1/briefing', async () => {
    const harness = {
      planTurn: async () => ({ model: 'x', fallbacks: [], effort: 'quick', system: [{ role: 'system', content: 'PROFILE: Kaushik, Hyderabad, builds apps' }], tools: [], verify: false, reason: '', taskType: 'chat' }),
      verify: async () => ({ ok: true, issues: [] }),
      afterTurn: async () => {},
      summarize: async () => '',
    } as unknown as HarnessHooks
    setHarnessHooks(harness)
    const weather: Tool = { name: 'weather', description: 'w', parameters: {}, risk: 'read', run: async () => ({ content: 'Hyderabad 31/22°C, 10% rain' }) }
    const models = new FakeModels((r) => {
      if (!r.messages.some((m) => m.role === 'tool')) return result('', { model: r.model, toolCalls: [{ id: 'w', type: 'function', function: { name: 'weather', arguments: '{"city":"Hyderabad"}' } }] })
      return result('**Clear day, 31°C — no umbrella needed.**\n\n## Today\n- Nothing pressing', { model: r.model, usage: usage(0.002) })
    })
    const rc = fakeRoute({ now: clock, models, tools: [weather] })
    expect((await call(routes, rc, 'GET', '/v1/briefing')).status).toBe(404)
    const r = (await (await call(routes, rc, 'POST', '/v1/briefing/run')).json()) as { taskId: string }
    await rc.settle()
    expect(getTask(rc.db, r.taskId)?.error).toBeUndefined()
    expect(getTask(rc.db, r.taskId)?.status).toBe('done')
    const b = latestBriefing(rc.db)
    expect(b?.date).toBe('2026-10-16')
    expect(b?.markdown).toMatch(/no umbrella/)
    const writer = models.calls[0] as ModelRequest
    expect(writer.messages[0]).toEqual({ role: 'system', content: 'PROFILE: Kaushik, Hyderabad, builds apps' })
    expect(writer.tools?.map((t) => t.function.name)).toEqual(['weather'])
    expect(rc.runs[0]?.notifications[0]).toMatchObject({ title: 'Your morning briefing', body: 'Clear day, 31°C — no umbrella needed.' })
    const got = (await (await call(routes, rc, 'GET', '/v1/briefing')).json()) as { id: string }
    expect(got.id).toBe(b?.id)
  })

  it('weekly review summarises tasks and spend', async () => {
    const models = new FakeModels((r) => result(`REVIEW\n${String(r.messages.at(-1)?.content)}`, { model: r.model }))
    const rc = fakeRoute({ now: clock, models })
    const done = insertTask(rc.db, { kind: 'research', title: 'Laptop research', prompt: 'p' }, NOW - 86_400_000)
    rc.db.run(`UPDATE tasks SET status = 'done', cost_usd = 0.12 WHERE id = ?`, done.id)
    const s = (await (await call(routes, rc, 'POST', '/v1/schedules', { kind: 'review', cron: '0 18 * * 0' })).json()) as { id: string; title: string }
    expect(s.title).toBe('Weekly review')
    await call(routes, rc, 'POST', `/v1/schedules/${s.id}/run`)
    await rc.settle()
    const last = getSchedule(rc.db, s.id)?.lastResult ?? ''
    expect(last).toMatch(/Laptop research/)
    expect(last).toMatch(/\$0\.12/)
  })
})

describe('agent tools', () => {
  const tool = (name: string) => agents.tools?.({} as never).find((t) => t.name === name) as Tool

  it('exposes the architecture tool names', () => {
    const names = agents.tools?.({} as never).map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining(['spawn_agents', 'deep_research', 'create_schedule', 'list_tasks', 'create_reminder', 'add_calendar_event', 'run_shortcut', 'open_url', 'draft_whatsapp', 'draft_sms', 'call_phone', 'compose_email_on_phone', 'copy_to_clipboard', 'set_alarm']),
    )
  })

  it('deep_research starts a background task through the Brain API', async () => {
    const seen: { path: string; body: unknown }[] = []
    setSelfFetch(async (path, init) => {
      seen.push({ path, body: JSON.parse(String(init?.body)) })
      return new Response(JSON.stringify({ id: 'task-123', title: 'x' }), { status: 201 })
    })
    const rc = fakeRoute()
    const run = rc.createRun({ conversationId: 'conv-1' })
    const r = await tool('deep_research').run({ question: 'Compare term insurance plans', depth: 'deep' }, run)
    expect(r.content).toMatch(/task-123/)
    expect(seen[0]).toEqual({ path: '/v1/tasks', body: { kind: 'research', prompt: 'Compare term insurance plans', depth: 'deep', conversationId: 'conv-1', notify: true } })
  })

  it('create_schedule asks for approval with the next run times, then saves via the API', async () => {
    const seen: unknown[] = []
    setSelfFetch(async (_p, init) => {
      seen.push(JSON.parse(String(init?.body)))
      return new Response(JSON.stringify({ id: 'sch-1', nextRunAt: Date.UTC(2026, 9, 17, 2, 0) }), { status: 201 })
    })
    const rc = fakeRoute({ now: clock })
    const run = rc.createRun({})
    const out = await viaLoop(run, tool('create_schedule'), { kind: 'prompt', cron: '30 7 * * *', prompt: 'AI news for me' })
    expect(run.approvals[0]).toMatchObject({ tool: 'create_schedule', risk: 'draft' })
    expect(run.approvals[0]?.preview).toMatch(/Every day at 07:30 \(Asia\/Kolkata\)\nNext runs: \w{3} \d+ \w{3} \d{4}, 07:30 · \w{3} \d+ \w{3} \d{4}, 07:30 · \w{3} \d+ \w{3} \d{4}, 07:30/)
    expect(out).toMatch(/Scheduled/)
    expect(seen[0]).toMatchObject({ kind: 'prompt', cron: '30 7 * * *', prompt: 'AI news for me' })
  })

  it('create_schedule does nothing when rejected', async () => {
    const fetchSpy = vi.fn()
    setSelfFetch(fetchSpy)
    const rc = fakeRoute({ approve: () => false })
    const run = rc.createRun({})
    const out = await viaLoop(run, tool('create_schedule'), { kind: 'prompt', cron: '0 9 * * *', prompt: 'x' })
    expect(out).toMatch(/did not approve/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('spawn_agents runs subagents in parallel and merges results', async () => {
    const models = new FakeModels((r) => result(`${r.feature} says hi`, { model: r.model, usage: usage(0.01) }))
    const rc = fakeRoute({ models })
    const run = rc.createRun({})
    const r = await tool('spawn_agents').run({ agents: [{ role: 'researcher', task: 'A', model: 'retired/model' }, { role: 'critic', task: 'B' }, { role: 'bogus', task: 'C' }] }, run)
    expect(r.content).toMatch(/agent:researcher says hi/)
    expect(r.content).toMatch(/agent:critic says hi/)
    expect(r.content).toMatch(/agent:custom says hi/)
    expect(models.calls.map((c) => c.model)).toEqual([GENERATION_MODEL, GENERATION_MODEL, GENERATION_MODEL])
  })

  it('list_tasks shows tasks and schedules', async () => {
    const rc = fakeRoute({ now: clock })
    insertTask(rc.db, { kind: 'research', title: 'Find a dentist', prompt: 'p' }, NOW)
    await call(routes, rc, 'POST', '/v1/schedules', { kind: 'prompt', cron: '30 7 * * *', prompt: 'AI news' })
    const r = await tool('list_tasks').run({}, rc.createRun({}))
    expect(r.content).toMatch(/Find a dentist/)
    expect(r.content).toMatch(/AI news \[prompt\] 30 7 \* \* \* — next Sat 17 Oct 2026, 07:30/)
  })
})
