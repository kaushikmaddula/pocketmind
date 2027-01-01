import { GENERATION_MODEL } from '../../src/core/generation'
import { describe, expect, it } from 'vitest'
import type { TurnInput } from '../../src/contracts'
import { classify, heuristicClassify, isTrivial, mapRoute, parseClassification, trivialRoute, type Classification } from '../../src/harness/router'
import { DEFAULT_ROUTING } from '../../src/core/settings'
import { fakeRunContext, msg, OTHER_TOOLS, testSettings } from './fakes'

const options = (o: Partial<TurnInput['options']> = {}): TurnInput['options'] => ({ model: 'auto', effort: 'auto', webSearch: 'auto', verify: false, ...o })
const input = (text: string, o: Partial<TurnInput['options']> = {}, extra: Partial<TurnInput> = {}) => ({
  conversationId: 'conv1',
  history: [msg('user', text)],
  userText: text,
  attachments: undefined,
  options: options(o),
  ...extra,
})
const env = (patch: { incognito?: boolean; available?: string[] } = {}) => ({
  settings: testSettings(),
  available: patch.available ?? [...OTHER_TOOLS, 'remember', 'recall_memory', 'forget_memory', 'update_profile'],
  incognito: !!patch.incognito,
})
const cls = (c: Partial<Classification>): Classification => ({
  taskType: 'chat',
  complexity: 'medium',
  freshFacts: false,
  tools: [],
  accounts: [],
  highStakes: false,
  deepResearch: false,
  reason: 'test',
  ...c,
})

describe('isTrivial', () => {
  it.each(['hi', 'Hey!', 'thanks', 'Thank you so much', 'ok', 'okay.', 'got it', '👍', 'good morning', 'bye 🙏'])('"%s" is small talk', (t) => {
    expect(isTrivial(t)).toBe(true)
  })
  it.each(['hi, what is the price of iPhone 17?', 'thanks, now compare both', 'ok so how do I fix this', 'no'.repeat(30)])('"%s" is not', (t) => {
    expect(isTrivial(t)).toBe(false)
  })
})

describe('heuristicClassify', () => {
  it('spots code and errors', () => {
    expect(heuristicClassify('TypeError: cannot read properties of undefined in my worker').taskType).toBe('coding')
    expect(heuristicClassify('```ts\nconst x = 1\n```\nwhy is this slow').taskType).toBe('coding')
  })
  it('spots money maths and needs code', () => {
    const c = heuristicClassify("what's 18% gst on 42,500")
    expect(c.taskType).toBe('math')
    expect(c.tools).toContain('code')
  })
  it('flags fresh facts and web for product research', () => {
    const c = heuristicClassify('best phone under 30k right now')
    expect(c.taskType).toBe('research')
    expect(c.freshFacts).toBe(true)
    expect(c.tools).toContain('web')
    expect(c.highStakes).toBe(false)
  })
  it('finds device actions, schedules, accounts and past chats', () => {
    expect(heuristicClassify('remind me to call the CA at 5pm').tools).toContain('device')
    expect(heuristicClassify('every morning send me the AI news').tools).toContain('agents')
    const gh = heuristicClassify('any open pull requests on my repos?')
    expect(gh.accounts).toContain('github')
    expect(gh.tools).toContain('accounts')
    expect(heuristicClassify('what did we decide about the pricing last time?').tools).toContain('chats')
  })
  it('marks deep research', () => {
    const c = heuristicClassify('do a deep research on UPI autopay rules for subscriptions')
    expect(c.deepResearch).toBe(true)
    expect(c.complexity).toBe('high')
  })
  it('treats an attached image as vision', () => {
    expect(heuristicClassify('what is this?', { images: 1 }).taskType).toBe('vision')
  })
})

describe('parseClassification', () => {
  const fallback = heuristicClassify('hello there friend, how are things')
  it('accepts valid output and drops unknown values', () => {
    const c = parseClassification(
      { taskType: 'coding', complexity: 'high', freshFacts: 'true', tools: ['web', 'teleport'], accounts: ['github', 'myspace'], highStakes: false, deepResearch: false, reason: 'Fix the deploy' },
      fallback,
    )
    expect(c).toMatchObject({ taskType: 'coding', complexity: 'high', freshFacts: true, tools: ['web'], accounts: ['github'], reason: 'Fix the deploy' })
  })
  it('falls back field by field', () => {
    const c = parseClassification({ taskType: 'dance', complexity: 9 }, fallback)
    expect(c.taskType).toBe(fallback.taskType)
    expect(c.complexity).toBe(fallback.complexity)
  })
})

describe('mapRoute', () => {
  it('maps task type to the routing table and effort to reasoning', () => {
    const r = mapRoute(input('fix my code'), cls({ taskType: 'coding', complexity: 'high' }), env())
    expect(r.model).toBe(DEFAULT_ROUTING.coding)
    expect(r.effort).toBe('deep')
    expect(r.reasoning).toEqual({ effort: 'high' })
    expect(r.maxTokens).toBe(16000)
    expect(r.fallbacks).not.toContain(r.model)
  })
  it('sends simple chat at quick effort to the quick model without tools', () => {
    const r = mapRoute(input('tell me a fun fact'), cls({ taskType: 'chat', complexity: 'low' }), env())
    expect(r.effort).toBe('quick')
    expect(r.model).toBe(DEFAULT_ROUTING.quick)
    expect(r.tools).toEqual([])
    expect(r.reasoning).toEqual({ enabled: false })
  })
  it('ignores a legacy model and honours explicit effort and verify', () => {
    const r = mapRoute(input('hello world program', { model: 'x-ai/grok-4.7', effort: 'deep', verify: true }), cls({ taskType: 'coding', complexity: 'low' }), env())
    expect(r.model).toBe(GENERATION_MODEL)
    expect(r.fallbacks).toEqual([])
    expect(r.effort).toBe('deep')
    expect(r.verify).toBe(true)
    expect(r.reason).not.toContain('your model choice')
  })
  it('adds web tools for fresh facts, and never when web search is off', () => {
    const fresh = cls({ taskType: 'research', freshFacts: true, tools: ['web'] })
    expect(mapRoute(input('iphone 17 price'), fresh, env()).tools).toEqual(expect.arrayContaining(['web_search', 'web_fetch']))
    const off = mapRoute(input('iphone 17 price', { webSearch: 'off' }), fresh, env())
    expect(off.tools).not.toContain('web_search')
    expect(off.plugins).toBeUndefined()
  })
  it('surfaces missing Exa tools without changing search providers', () => {
    const r = mapRoute(input('latest news', { webSearch: 'on' }), cls({ freshFacts: true }), env({ available: ['remember'] }))
    expect(r.plugins).toBeUndefined()
    expect(r.notes.join(' ')).toContain('Exa search is unavailable')
  })
  it('forces research mode explicitly and respects the web-off override even for subagents', () => {
    const forced = mapRoute(input('Compare these', { research: true, effort: 'quick' }), cls({ taskType: 'chat' }), env())
    expect(forced).toMatchObject({ delegate: 'research', effort: 'deep', taskType: 'research' })
    expect(forced.tools).toContain('web_search')
    const off = mapRoute(input('Do deep research', { research: true, webSearch: 'off' }), cls({ deepResearch: true, complexity: 'high', tools: ['agents', 'web'] }), env())
    expect(off.delegate).toBeUndefined()
    for (const tool of ['web_search', 'web_fetch', 'spawn_agents', 'deep_research']) expect(off.tools).not.toContain(tool)
  })
  it('only offers registered tools, and adds connector tools by account prefix', () => {
    const r = mapRoute(input('my PRs'), cls({ taskType: 'coding', tools: ['accounts', 'image'], accounts: ['github'] }), env({ available: ['github_list_repos', 'github_get_pr', 'vercel_list_deployments', 'remember'] }))
    expect(r.tools).toEqual(expect.arrayContaining(['github_list_repos', 'github_get_pr', 'remember']))
    expect(r.tools).not.toContain('vercel_list_deployments')
    expect(r.tools).not.toContain('generate_image')
  })
  it('offers run_code for money maths even when the classifier calls it chat, and the library for research', () => {
    const money = mapRoute(input('EMI for ₹12 lakh at 8.75% over 5 years, should I take it?'), cls({ taskType: 'chat', highStakes: true }), env())
    expect(money.tools).toContain('run_code')
    const research = mapRoute(input('compare these two phones'), cls({ taskType: 'research', tools: ['web'] }), env({ available: [...OTHER_TOOLS] }))
    expect(research.tools).toEqual(expect.arrayContaining(['web_search', 'search_library']))
    const chatOnly = mapRoute(input('tell me a story'), cls({ taskType: 'chat' }), env())
    expect(chatOnly.tools).not.toContain('run_code')
  })
  it('drops memory tools in incognito', () => {
    const r = mapRoute(input('remember I like chai'), cls({ tools: ['memory'] }), env({ incognito: true }))
    expect(r.tools).not.toContain('remember')
    expect(r.tools).not.toContain('forget_memory')
  })
  it('turns verification on for high-stakes / numeric / code answers at balanced+ effort only', () => {
    expect(mapRoute(input('which loan'), cls({ highStakes: true }), env()).verify).toBe(true)
    expect(mapRoute(input('fix it'), cls({ taskType: 'coding' }), env()).verify).toBe(true)
    expect(mapRoute(input('write a poem'), cls({ taskType: 'writing' }), env()).verify).toBe(false)
    expect(mapRoute(input('emi?', { effort: 'quick' }), cls({ taskType: 'math', highStakes: true }), env()).verify).toBe(false)
  })
  it('explains unavailable image generation, rejects Council and delegates deep research', () => {
    const image = mapRoute(input('draw a poster'), cls({ taskType: 'image', tools: ['image'] }), env())
    expect(image.tools).not.toContain('generate_image')
    expect(image.notes.join(' ')).toContain('Image generation and editing are unavailable')
    expect(() => mapRoute(input('q', { council: ['a/x', 'b/y'] }), cls({}), env())).toThrow(/Council/)
    expect(mapRoute(input('deep research on X'), cls({ deepResearch: true, complexity: 'high' }), env()).delegate).toBe('research')
    expect(mapRoute(input('deep research on X', { effort: 'quick' }), cls({ deepResearch: true }), env()).delegate).toBeUndefined()
  })
  it('uses settings.defaultEffort when the turn says auto', () => {
    const r = mapRoute(input('x'), cls({ complexity: 'high' }), { ...env(), settings: testSettings({ defaultEffort: 'balanced' }) })
    expect(r.effort).toBe('balanced')
  })
})

describe('trivialRoute', () => {
  it('uses the quick model and no tools', () => {
    const r = trivialRoute(input('thanks'), testSettings())
    expect(r).toMatchObject({ model: DEFAULT_ROUTING.quick, tools: [], effort: 'quick', verify: false })
  })
})

describe('classify', () => {
  it('uses the helper model and merges hard keyword signals', async () => {
    const ctx = fakeRunContext()
    ctx.models.jsonReplies.router = { taskType: 'chat', complexity: 'low', freshFacts: false, tools: [], accounts: [], highStakes: false, deepResearch: false, reason: 'Reminder request' }
    const { classification, source } = await classify(input('remind me to pay rent tomorrow at 9'), ctx)
    expect(source).toBe('model')
    expect(classification.tools).toContain('device')
    const call = ctx.models.calls.find((c) => c.req.feature === 'router')!
    expect(call.req.model).toBe(GENERATION_MODEL)
    expect(call.req.responseSchema?.name).toBe('route')
  })
  it('falls back to heuristics when the router call fails', async () => {
    const ctx = fakeRunContext()
    ctx.models.failJson.add('router')
    ctx.models.textReplies.router = 'not json'
    const { classification, source } = await classify(input('fix this TypeError in my code'), ctx)
    expect(source).toBe('heuristic')
    expect(classification.taskType).toBe('coding')
  })
})
