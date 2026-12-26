import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TurnInput } from '../../src/contracts'
import { applyOps } from '../../src/harness/memory/extract'
import { saveMemory } from '../../src/harness/memory/save'
import { getMemory, insertMemory, listMemories } from '../../src/harness/memory/store'
import { planTurn } from '../../src/harness/plan'
import { putProfile, putStyle } from '../../src/harness/state'
import { harnessTools } from '../../src/harness/tools'
import { tracePlan } from '../../src/harness/tracing'
import { fakeRunContext, NOW, systemText } from './fakes'

const turn = (options: Partial<TurnInput['options']> = {}): TurnInput => ({
  conversationId: 'private-conversation',
  history: [],
  userText: 'Private reminder about a secret sailboat',
  attachments: [],
  options: { model: 'auto', effort: 'auto', webSearch: 'auto', verify: false, ...options },
})

function fixture() {
  const ctx = fakeRunContext({ settings: { ownerName: 'PrivateName' } })
  putProfile(ctx, { markdown: 'PrivateProfile', updatedAt: 0, interviewDone: true })
  putStyle(ctx, { rules: ['PrivateStyle'], examples: [], updatedAt: 0 })
  ctx.models.jsonReplies.router = { taskType: 'planning', complexity: 'medium', tools: ['memory'], reason: 'Private reason' }
  const memories = [undefined, 'blue', 'red'].map((projectId) =>
    insertMemory(ctx.db, { text: 'Secret sailboat in ' + (projectId ?? 'home'), kind: 'instruction', source: 'manual', projectId }, NOW.getTime()))
  const background: Promise<unknown>[] = []
  ctx.waitUntil = p => { background.push(p) }
  return { ctx, memories, background }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('LangGraph planning and scoped context', () => {
  it('runs concurrent planners with disjoint memory and no cross-project profile or style', async () => {
    const { ctx } = fixture()
    const plans = await Promise.all([undefined, 'blue', 'red'].map((projectId) => planTurn(turn({ projectId }), ctx)))
    const [personal, blue, red] = plans.map((p) => systemText(p.system))
    expect(personal).toContain('sailboat in home')
    expect(personal).not.toMatch(/in blue|in red/)
    expect(personal).toContain('PrivateProfile')
    expect(blue).toContain('sailboat in blue')
    expect(blue).not.toMatch(/in home|in red|PrivateName|PrivateProfile|PrivateStyle/)
    expect(red).toContain('sailboat in red')
    expect(red).not.toMatch(/in home|in blue/)
  })

  it('scopes exact duplicates, deletion by id, and extractor updates to one project', async () => {
    const { ctx, memories } = fixture()
    const personal = memories[0]!
    ctx.projectId = 'blue'
    const copy = await saveMemory(ctx.db, ctx.models, { text: personal.text, projectId: 'blue', source: 'manual', kind: 'fact' }, Date.now())
    expect(copy.memory.id).not.toBe(personal.id)
    const forget = harnessTools().find((t) => t.name === 'forget_memory')!
    expect((await forget.run({ id: personal.id }, ctx)).isError).toBe(true)
    await applyOps(ctx.db, ctx.models, { add: [], delete: [personal.id], update: [{ id: personal.id, text: 'Changed' }] }, { projectId: 'blue', now: Date.now() })
    expect(getMemory(ctx.db, personal.id)?.text).toBe(personal.text)
    expect(listMemories(ctx.db, { projectId: 'blue' })).toHaveLength(2)
  })

  it('rejects Council and supports explicit research even on small talk', async () => {
    const { ctx } = fixture()
    await expect(planTurn({ ...turn({ council: ['a', 'b'] }), userText: 'Hey' }, ctx)).rejects.toThrow(/Council/)
    expect(ctx.models.calls).toHaveLength(0)
    const research = await planTurn({ ...turn({ research: true }), userText: 'Hi' }, ctx)
    expect(research.delegate).toBe('research')
  })

  it('rejects forced research without Exa before charging the owner', async () => {
    const ctx = fakeRunContext({ tools: [] })
    await expect(planTurn(turn({ research: true }), ctx)).rejects.toThrow('Research needs Exa')
    expect(ctx.models.calls).toHaveLength(0)
    expect(ctx.models.embedCalls).toHaveLength(0)
  })

  it('keeps working without memory if SQLite recall is unavailable', async () => {
    const { ctx } = fixture()
    const spy = vi.spyOn(ctx.db, 'all').mockImplementation(() => { throw new Error('private SQL error') })
    const plan = await planTurn(turn(), ctx)
    expect(spy).toHaveBeenCalled()
    expect(systemText(plan.system)).not.toContain('sailboat')
    expect(plan.model).toBeTruthy()
  })
})

describe('LangSmith opt-in', () => {
  it('does not trace private turns even under ambient SDK tracing', async () => {
    vi.stubEnv('LANGSMITH_TRACING', 'true')
    vi.stubEnv('LANGSMITH_API_KEY', 'test-key')
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
    const { ctx, background } = fixture()
    ctx.env.POCKETMIND_LANGSMITH_KEY = 'fake'
    await planTurn(turn(), ctx)
    ctx.env.POCKETMIND_TRACE_METADATA = 'true'
    ctx.incognito = true
    const plan = await planTurn(turn(), ctx)
    expect(systemText(plan.system)).not.toMatch(/sailboat|PrivateName|PrivateProfile|PrivateStyle/)
    expect(plan.tools).not.toContain('recall_memory')
    ctx.incognito = false
    ctx.memoryDisabled = true
    await planTurn(turn(), ctx)
    ctx.memoryDisabled = false
    tracePlan(ctx, Date.now(), 'raw user prompt', 'matched')
    expect(background).toHaveLength(0)
    expect(spy).not.toHaveBeenCalled()
  })

  it('requires both the metadata flag and a key, and suppresses real private planners', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
    const { ctx, background } = fixture()
    ctx.env.POCKETMIND_TRACE_METADATA = 'true'
    await planTurn(turn(), ctx)
    ctx.env.POCKETMIND_LANGSMITH_KEY = 'fake'
    ctx.incognito = true
    await planTurn(turn(), ctx)
    ctx.incognito = false
    ctx.memoryDisabled = true
    await planTurn(turn(), ctx)
    expect(background).toHaveLength(0)
    expect(spy).not.toHaveBeenCalled()
  })

  it('posts exactly one content-free, fixed-schema trace when explicitly enabled', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 202 }))
    const { ctx, background } = fixture()
    ctx.env.POCKETMIND_TRACE_METADATA = 'true'
    ctx.env.POCKETMIND_LANGSMITH_KEY = 'fake'
    await planTurn(turn(), ctx)
    await Promise.all(background)
    expect(spy).toHaveBeenCalledTimes(1)
    const [url, init] = spy.mock.calls[0]!
    expect(url).toBe('https://api.smith.langchain.com/runs')
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { 'x-api-key': 'fake' } })
    expect(JSON.parse(String(init?.body))).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), name: 'PocketMind planner', run_type: 'chain', session_name: 'pocketmind',
      inputs: {}, outputs: {}, start_time: expect.any(String), end_time: expect.any(String),
      extra: { metadata: { dispatch: 'chat', recall: 'matched' } },
    })
  })

  it('never forwards an exporter failure to the caller or logs response content', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('private credential error'))
    const { ctx, background } = fixture()
    ctx.env.POCKETMIND_TRACE_METADATA = 'true'
    ctx.env.POCKETMIND_LANGSMITH_KEY = 'fake'
    const plan = await planTurn(turn(), ctx)
    await Promise.all(background)
    expect(plan.model).toBeTruthy()
    expect(spy.mock.calls).toEqual([['[planner] metadata trace unavailable']])
  })
})
