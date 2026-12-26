/**
 * End to end through the real Worker + Durable Object + core run engine, with a content-aware fake OpenRouter
 * (answers router / memory / critic / style / title calls by what they ask for) and the deterministic embedder.
 */
import { GENERATION_MODEL } from '../../src/core/generation'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainEvent, Memory, Message, Profile, StyleCard } from '../../../shared/protocol'
import { REVISE_INSTRUCTIONS } from '../../src/harness/verify'
import { api, apiJson, idle, readEvents, textOf, textReply, toolCallReply, withCore, type Chunk } from '../core/helpers'
import { searchMessages } from '../../src/core/api'
import { fakeEmbed } from './embed-fake'

interface Script {
  route: Record<string, unknown>
  ops: Record<string, unknown>
  review: Record<string, unknown>
  style: Record<string, unknown>
  title: string
  revised: string
  /** main answers (and tool rounds), in order */
  chat: Chunk[][]
}

let script: Script
const requests: Record<string, any>[] = []

const json = (v: unknown) => textReply(JSON.stringify(v), { pieces: 1 })
const route = (r: Partial<Record<string, unknown>>) => ({
  taskType: 'chat',
  complexity: 'medium',
  freshFacts: false,
  tools: [],
  accounts: [],
  highStakes: false,
  deepResearch: false,
  reason: 'Test route',
  ...r,
})

function answer(body: Record<string, any>): Chunk[] {
  const schema = body.response_format?.json_schema?.name as string | undefined
  const system = String(body.messages?.[0]?.content ?? '')
  const lastUser = String([...(body.messages ?? [])].reverse().find((m: any) => m.role === 'user')?.content ?? '')
  if (schema === 'route') return json(script.route)
  if (schema === 'memory_ops') return json(script.ops)
  if (schema === 'review') return json(script.review)
  if (schema === 'style_card') return json(script.style)
  if (system.startsWith('Write a short, specific title')) return textReply(script.title)
  if (system.includes(REVISE_INSTRUCTIONS) && lastUser.includes('<problems>')) return textReply(script.revised)
  return script.chat.shift() ?? textReply('(no scripted answer)')
}

const CATALOG = {
  data: [GENERATION_MODEL, 'test/model', 'other/critic'].map((id) => ({
    id,
    name: id,
    context_length: 128000,
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    pricing: { prompt: '0.000001', completion: '0.000002' },
    supported_parameters: ['tools', 'tool_choice', 'max_tokens', 'response_format', 'structured_outputs'],
  })),
}

beforeAll(() => {
  const original = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith('https://openrouter.ai/api/v1/models')) return Response.json(CATALOG)
    if (url.startsWith('https://openrouter.ai/api/v1/chat/completions')) {
      const body = JSON.parse(String(init?.body ?? '{}'))
      requests.push(body)
      const enc = new TextEncoder()
      const chunks = answer(body)
      return new Response(
        new ReadableStream({
          start(c) {
            for (const ch of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify(ch)}\n\n`))
            c.enqueue(enc.encode('data: [DONE]\n\n'))
            c.close()
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    }
    return original(input as RequestInfo, init)
  })
})
afterAll(() => vi.restoreAllMocks())

beforeEach(async () => {
  requests.length = 0
  script = {
    route: route({}),
    ops: { add: [], update: [], delete: [] },
    review: { verdict: 'pass', issues: [] },
    style: { rules: [], examples: [] },
    title: 'Test title',
    revised: 'Revised answer',
    chat: [],
  }
  // Workers AI is remote-only; the deterministic embedder stands in for bge-m3
  await withCore((core) => {
    ;(core.baseModels as { embed: (t: string[]) => Promise<Float32Array[]> }).embed = async (texts) => texts.map(fakeEmbed)
  })
  await apiJson('/v1/settings', {
    method: 'PATCH',
    json: {
      helperModel: 'test/model',
      criticModel: 'other/critic',
      routing: Object.fromEntries(['chat', 'quick', 'coding', 'research', 'writing', 'analysis', 'vision', 'image', 'math', 'planning'].map((t) => [t, 'test/model'])),
    },
  })
})
afterEach(() => idle())

const chat = async (body: Record<string, unknown>) => readEvents(await api('/v1/chat', { method: 'POST', json: body }))
const ofType = <T extends BrainEvent['type']>(events: { event: BrainEvent }[], type: T) =>
  events.map((e) => e.event).filter((e): e is Extract<BrainEvent, { type: T }> => e.type === type)
const chatRequests = () => requests.filter((r) => !r.response_format && String(r.messages?.[0]?.content ?? '').startsWith('You are PocketMind'))

describe('harness through /v1/chat', () => {
  it('routes, uses profile + relevant memories, learns a memory and retitles the chat', async () => {
    await apiJson('/v1/profile', { method: 'PUT', json: { markdown: '## Work\n- Solo iOS developer using Expo' } })
    await apiJson('/v1/memories', { method: 'POST', json: { text: 'Laptop budget is ₹1.5 lakh for Xcode work', kind: 'goal' } })
    await apiJson('/v1/memories', { method: 'POST', json: { text: 'Has a dog named Bruno', kind: 'person' } })
    script.route = route({ taskType: 'research', reason: 'Laptop pick for Xcode' })
    script.ops = { add: [{ text: 'Wants a 15-inch screen', kind: 'preference' }], update: [], delete: [] }
    script.title = 'Laptop for Xcode under ₹1.5 lakh'
    script.chat = [textReply('Get the MacBook Air 15 with 24 GB.')]

    const events = await chat({ text: 'which laptop should I buy for xcode work? I want a 15-inch screen' })
    await idle()

    expect(ofType(events, 'route')[0]).toMatchObject({ model: GENERATION_MODEL, effort: 'balanced', reason: 'Laptop pick for Xcode · balanced' })
    const sent = chatRequests()[0]!
    const system = sent.messages.filter((m: any) => m.role === 'system').map((m: any) => m.content).join('\n')
    expect(system).toContain('You are PocketMind')
    expect(system).toContain('Solo iOS developer using Expo')
    expect(system).toContain('Laptop budget is ₹1.5 lakh')
    expect(system).not.toContain('Bruno')
    expect(sent.tools.map((t: any) => t.function.name)).toEqual(expect.arrayContaining(['remember', 'recall_memory']))

    const memoryEvent = ofType(events, 'memory')[0]
    expect(memoryEvent).toMatchObject({ added: 1, note: 'Remembered: Wants a 15-inch screen' })
    const titles = ofType(events, 'title').map((t) => t.title)
    expect(titles.at(-1)).toBe('Laptop for Xcode under ₹1.5 lakh')

    const { memories } = await apiJson<{ memories: Memory[] }>('/v1/memories')
    expect(memories.map((m) => m.text)).toContain('Wants a 15-inch screen')
    expect(memories.find((m) => m.text.startsWith('Laptop budget'))?.useCount).toBe(1)
    const done = ofType(events, 'done')[0]!.message
    const conv = await apiJson<{ messages: Message[] }>(`/v1/conversations/${done.conversationId}`)
    expect(conv.messages.at(-1)?.memoryNote).toBe('Remembered: Wants a 15-inch screen')
  })

  it('accepts a retired model id from old clients but sends every call to DeepSeek', async () => {
    script.chat = [textReply('Done')]
    const events = await chat({ text: 'Write a short message', options: { model: 'test/model', webSearch: 'off' } })
    await idle()
    expect(ofType(events, 'done')[0]?.message.model).toBe(GENERATION_MODEL)
    expect(requests.length).toBeGreaterThan(1)
    expect(requests.every((req) => req.model === GENERATION_MODEL && req.models == null)).toBe(true)
    const { models } = await apiJson<{ models: { id: string }[] }>('/v1/models')
    expect(models.map((m) => m.id)).toEqual([GENERATION_MODEL])
  })

  it('small talk with Web off skips the router and memory', async () => {
    script.chat = [textReply('Hey! What are we building today?')]
    const events = await chat({ text: 'hi', options: { webSearch: 'off' } })
    expect(ofType(events, 'route')[0]?.reason).toBe('Small talk · quick reply')
    expect(requests.some((r) => r.response_format?.json_schema?.name === 'route')).toBe(false)
  })

  it('verifies a high-stakes answer and replaces it when the critic finds a real problem', async () => {
    script.route = route({ taskType: 'math', highStakes: true, reason: 'Loan EMI decision' })
    script.review = { verdict: 'revise', issues: [{ type: 'math', severity: 'major', detail: 'EMI is wrong', fix: 'Use ₹20,758' }] }
    script.revised = '**EMI: ₹20,758/month.**'
    script.chat = [textReply('EMI is about ₹18,500 a month, so it is fine. ' + 'Here is a longer explanation of the loan maths. '.repeat(4))]
    const events = await chat({ text: 'EMI for ₹10 lakh at 9% for 5 years — should I take it?' })
    expect(textOf(events)).toBe('**EMI: ₹20,758/month.**')
    const check = ofType(events, 'step').filter((s) => s.step.kind === 'check').at(-1)
    expect(check?.step.detail).toContain('EMI is wrong')
    expect(requests.find((r) => r.response_format?.json_schema?.name === 'review')?.model).toBe(GENERATION_MODEL)
  })

  it('incognito turns read no memories and learn nothing', async () => {
    await apiJson('/v1/memories', { method: 'POST', json: { text: 'Always cite page numbers', kind: 'instruction' } })
    script.ops = { add: [{ text: 'Should not be stored', kind: 'fact' }], update: [], delete: [] }
    script.chat = [textReply('Sure.')]
    const events = await chat({ text: 'tell me something about trains in India', options: { incognito: true } })
    await idle()
    const system = chatRequests()[0]!.messages.filter((m: any) => m.role === 'system').map((m: any) => m.content).join('\n')
    expect(system).not.toContain('cite page numbers')
    expect(ofType(events, 'memory')).toHaveLength(0)
    const { memories } = await apiJson<{ memories: Memory[] }>('/v1/memories')
    expect(memories.map((m) => m.text)).not.toContain('Should not be stored')
  })
})

describe('interview, feedback and style through the real routes', () => {
  it('runs the about-me interview: first question, then update_profile from the chat', async () => {
    const start = await apiJson<{ conversationId: string; created: boolean; question: string }>('/v1/profile/interview', { method: 'POST' })
    expect(start.created).toBe(true)
    const conv = await apiJson<{ messages: Message[] }>(`/v1/conversations/${start.conversationId}`)
    expect(conv.messages[0]).toMatchObject({ role: 'assistant', text: start.question })

    script.chat = [
      toolCallReply([{ id: 'call1', name: 'update_profile', args: { section: 'Work', content: '- Builds iOS apps with Expo', mode: 'append' } }]),
      textReply('Got it. Which project has the nearest deadline?'),
    ]
    const events = await chat({ conversationId: start.conversationId, text: 'I build iOS apps with Expo, mostly alone' })
    await idle()
    expect(ofType(events, 'route')[0]?.reason).toBe('About-me interview')
    const first = chatRequests()[0]!
    expect(String(first.messages[0].content)).toContain('ONE sharp, specific question')
    expect(first.tools.map((t: any) => t.function.name)).toContain('update_profile')
    expect(textOf(events)).toBe('Got it. Which project has the nearest deadline?')
    const profile = await apiJson<Profile>('/v1/profile')
    expect(profile.markdown).toMatch(/## Work\n(- .*\n)*- Builds iOS apps with Expo/)
    // no memory extraction inside the interview
    expect(requests.some((r) => r.response_format?.json_schema?.name === 'memory_ops')).toBe(false)

    const again = await apiJson<{ conversationId: string; created: boolean }>('/v1/profile/interview', { method: 'POST' })
    expect(again).toEqual({ conversationId: start.conversationId, created: false })
  })

  it('a 👎 with a reason updates the style card, which then shapes the next prompt', async () => {
    script.chat = [textReply('There are many options; it depends on your needs.')]
    const events = await chat({ text: 'which bank for a salary account?' })
    const message = ofType(events, 'done')[0]!.message
    script.style = { rules: ['Commit to one pick and say why in one line'], examples: [] }
    await apiJson(`/v1/messages/${message.id}/feedback`, { method: 'POST', json: { rating: -1, reason: 'too generic, just pick one' } })
    await idle()
    const card = await apiJson<StyleCard>('/v1/style')
    expect(card.rules).toEqual(['Commit to one pick and say why in one line'])
    const styleCall = requests.find((r) => r.response_format?.json_schema?.name === 'style_card')!
    expect(JSON.stringify(styleCall.messages)).toContain('which bank for a salary account?')

    requests.length = 0
    script.chat = [textReply('HDFC.')]
    await chat({ text: 'and for a credit card?' })
    const system = chatRequests()[0]!.messages.filter((m: any) => m.role === 'system').map((m: any) => m.content).join('\n')
    expect(system).toContain('Commit to one pick and say why in one line')
  })

  it('memory CRUD and search work against the DO database', async () => {
    const m = await apiJson<Memory>('/v1/memories', { method: 'POST', json: { text: 'Sister Priya is getting married on 2026-12-12', kind: 'person' } })
    const hits = await apiJson<{ memories: (Memory & { score: number })[] }>('/v1/memories?q=wedding%20gift%20for%20my%20sister')
    expect(hits.memories[0]?.id).toBe(m.id)
    expect((await apiJson<Memory>(`/v1/memories/${m.id}`, { method: 'PATCH', json: { pinned: true } })).pinned).toBe(true)
    expect((await api('/v1/memories', { method: 'POST', json: { text: 'my password is hunter2' } })).status).toBe(400)
    expect(await apiJson(`/v1/memories/${m.id}`, { method: 'DELETE' })).toEqual({ ok: true })
  })
})

describe('project and assistant privacy in the Durable Object', () => {
  it('recalls and learns within a project and rejects cross-project duplicates and stale scope overrides', async () => {
    const existingPersonal = (await apiJson('/v1/memories?projectId=')).memories.length
    const existingAll = (await apiJson('/v1/memories')).memories.length
    const project = await apiJson('/v1/projects', { method: 'POST', json: { name: 'Expedition', instructions: 'Distances in nautical miles.' } })
    const projectId = project.id
    const postMemory = (text: string, projectId?: string) =>
      apiJson<Memory>('/v1/memories', { method: 'POST', json: { text, pinned: true, projectId } })
    const home = await postMemory('The boat is blue')
    const scoped = await postMemory('The boat is blue', projectId)
    expect(home.id).not.toBe(scoped.id)
    await postMemory('Only at home')
    await postMemory('Project compass arrived', projectId)
    await apiJson('/v1/profile', { method: 'PUT', json: { markdown: 'Personal profile secret' } })
    script.ops = { add: [{ text: 'The crew sails in May', kind: 'event' }], update: [], delete: [] }
    script.chat = [textReply('Got it.')]
    const first = await chat({ text: 'Plan the ocean voyage for May', options: { projectId } })
    await idle()
    const conversationId = ofType(first, 'run')[0]!.conversationId
    expect(JSON.stringify(requests)).not.toMatch(/Only at home|Personal profile secret/)
    expect(JSON.stringify(chatRequests()[0])).toContain('Distances in nautical miles')
    expect(JSON.stringify(chatRequests()[0])).toContain('Project compass arrived')
    const scopedNotes = await apiJson<{ memories: Memory[] }>(`/v1/memories?projectId=${projectId}`)
    expect(scopedNotes.memories.map(m => m.text)).toContain('The crew sails in May')
    expect(scopedNotes.memories.every(m => m.projectId === projectId)).toBe(true)
    const personal = (await apiJson<{ memories: Memory[] }>('/v1/memories?projectId=')).memories
    expect(personal).toHaveLength(existingPersonal + 2)
    expect(personal.every((m) => !m.projectId)).toBe(true)
    expect((await apiJson('/v1/memories')).memories).toHaveLength(existingAll + 5)
    await withCore((core) => {
      expect(searchMessages(core.db, 'voyage', 20, null)).toEqual([])
      expect(searchMessages(core.db, 'voyage', 20, projectId)).toHaveLength(1)
    })
    requests.length = 0
    script.chat = [textReply('Here is the plan.')]
    await chat({ text: 'What should I pack?', conversationId, options: { projectId: 'stale-project' } })
    expect(JSON.stringify(chatRequests()[0])).toContain('Project compass arrived')
  })

  it('resolves assistant instructions and prevents a memory-disabled translator from reading or learning', async () => {
    await apiJson('/v1/memories', { method: 'POST', json: { text: 'Private sailboat', pinned: true } })
    script.chat = [textReply('Buenos días.')]
    script.ops = { add: [{ text: 'Should never be learned', kind: 'fact' }], update: [], delete: [] }
    await chat({ text: 'Translate to Spanish: Good morning', options: { assistantId: 'builtin-translator' } })
    await idle()
    const sent = chatRequests()[0]!
    expect(sent.messages[0].content).toContain('professional translator')
    expect(JSON.stringify(sent.messages)).not.toContain('Private sailboat')
    expect(JSON.stringify(sent.tools ?? [])).not.toMatch(/remember|recall_memory|search_chats/)
    expect(requests.some((r) => r.response_format?.json_schema?.name === 'memory_ops')).toBe(false)
  })

  it('incognito suppresses profile, verifier fallback, feedback learning and chat search', async () => {
    await apiJson('/v1/settings', { method: 'PATCH', json: { ownerName: 'OwnerSecret' } })
    await apiJson('/v1/profile', { method: 'PUT', json: { markdown: 'ProfileSecret' } })
    script.chat = [textReply('Long draft for verification. '.repeat(8))]
    const events = await chat({ text: 'Check sailboat plans', options: { incognito: true, verify: true } })
    const message = ofType(events, 'done')[0]!.message
    await apiJson(`/v1/messages/${message.id}/feedback`, { method: 'POST', json: { rating: -1, reason: 'FeedbackSecret' } })
    await idle()
    expect(JSON.stringify(requests)).not.toMatch(/OwnerSecret|ProfileSecret|FeedbackSecret|memory_ops|style_card/)
    expect(ofType(events, 'title')).toEqual([])
    expect((await apiJson('/v1/search?q=sailboat')).hits).toEqual([])
  })
})
