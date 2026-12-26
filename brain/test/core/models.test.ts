import { GENERATION_MODEL } from '../../src/core/generation'
import { afterEach, describe, expect, it } from 'vitest'
import { BrainError, type ModelChunk } from '../../src/contracts'
import { OpenRouterClient, mergeReasoningDetails, parseLooseJson, toWireMessages } from '../../src/core/models'
import { fakeOpenRouter, textReply, usageChunk, type FakeOpenRouter } from './helpers'

let fake: FakeOpenRouter | undefined
afterEach(() => {
  fake?.restore()
  fake = undefined
})

const client = () => new OpenRouterClient({ apiKey: 'k', backoffMs: 1 })

async function collect(it: AsyncIterable<ModelChunk>): Promise<ModelChunk[]> {
  const out: ModelChunk[] = []
  for await (const c of it) out.push(c)
  return out
}

describe('OpenRouterClient', () => {
  it('turns reasoning off without sending incompatible effort controls for research', async () => {
    fake = fakeOpenRouter({ chunks: textReply('Visible text') })
    await client().complete({ model: GENERATION_MODEL, messages: [], feature: 'research', reasoning: { enabled: false, effort: 'high', exclude: true } })
    expect(fake.requests[0]!.reasoning).toEqual({ enabled: false })
  })
  it('streams reasoning, citations, images and accumulated tool calls with real cost', async () => {
    fake = fakeOpenRouter({
      chunks: [
        { choices: [{ delta: { reasoning: 'Think', reasoning_details: [{ type: 'reasoning.text', text: 'Think', index: 0 }] } }] },
        { choices: [{ delta: { reasoning: 'ing…', reasoning_details: [{ type: 'reasoning.text', text: 'ing…', index: 0, signature: 'sig' }] } }] },
        { choices: [{ delta: { content: 'See ', annotations: [{ type: 'url_citation', url_citation: { url: 'https://a.example/x?utm_source=y', title: 'A' } }] } }] },
        { choices: [{ delta: { images: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'web_', arguments: '{"q":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'search', arguments: '"rain"}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        { ...usageChunk(0.0042, 1200, 80), model: GENERATION_MODEL },
      ],
    })
    const chunks = await collect(client().stream({ model: GENERATION_MODEL, messages: [{ role: 'user', content: 'hi' }], feature: 'chat' }))
    expect(chunks.flatMap((c) => (c.type === 'reasoning' ? [c.delta] : [])).join('')).toBe('Thinking…')
    expect(chunks.find((c) => c.type === 'citations')).toEqual({ type: 'citations', citations: [{ url: 'https://a.example/x', title: 'A' }] })
    expect(chunks.find((c) => c.type === 'images')).toEqual({ type: 'images', dataUrls: ['data:image/png;base64,iVBORw0KGgo='] })
    expect(chunks.find((c) => c.type === 'tool_call')).toEqual({
      type: 'tool_call',
      call: { id: 'call_1', type: 'function', function: { name: 'web_search', arguments: '{"q":"rain"}' } },
    })
    expect(chunks.find((c) => c.type === 'usage')).toEqual({
      type: 'usage',
      usage: { inputTokens: 1200, outputTokens: 80, costUsd: 0.0042 },
      model: GENERATION_MODEL,
    })
    const finish = chunks.at(-1) as Extract<ModelChunk, { type: 'finish' }>
    expect(finish.reason).toBe('tool_calls')
    expect(finish.reasoningDetails).toEqual([{ type: 'reasoning.text', text: 'Thinking…', index: 0, signature: 'sig' }])
  })

  it('counts BYOK upstream cost', async () => {
    fake = fakeOpenRouter({
      chunks: [
        { choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 2, completion_tokens: 9, cost: 0.000003, is_byok: true, cost_details: { upstream_inference_cost: 0.0000705 } } },
      ],
    })
    const r = await client().complete({ model: GENERATION_MODEL, messages: [], feature: 't' })
    expect(r.usage.costUsd).toBeCloseTo(0.0000735, 10)
  })

  it('rejects implicit web models or plugins and excludes them from model fallbacks', async () => {
    const req = { model: GENERATION_MODEL, messages: [], feature: 'test' }
    for (const id of ['test/model:online', 'perplexity/sonar-pro', 'openai/gpt-4o-search-preview']) {
      await expect(client().buildBody({ ...req, model: id })).rejects.toThrow(/Exa/)
    }
    await expect(client().buildBody({ ...req, plugins: [{ id: 'web' }] })).rejects.toThrow(/Exa/)
  })

  it('keeps reasoning, JSON schema and tools while dropping alternate models', async () => {
    fake = fakeOpenRouter({ chunks: textReply('{"a":1}') })
    await client().complete({
      model: GENERATION_MODEL,
      fallbacks: ['other/model', GENERATION_MODEL, 'test/foo:online'],
      messages: [
        { role: 'system', content: 's' },
        { role: 'assistant', content: '', reasoning: 'hidden' },
        { role: 'user', content: 'u' },
      ],
      reasoning: { effort: 'high' },
      tools: [{ type: 'function', function: { name: 't', description: 'd', parameters: { type: 'object' } } }],
      toolChoice: 'auto',
      maxTokens: 500,
      temperature: 0.3,
      responseSchema: { name: 'x', schema: { type: 'object' } },
      feature: 'test',
    })
    const body = fake.requests[0]!
    expect(body.model).toBe(GENERATION_MODEL)
    expect(body.models).toBeUndefined()
    expect(body.reasoning).toEqual({ effort: 'high' })
    expect(body.plugins).toBeUndefined()
    expect(body.tool_choice).toBe('auto')
    expect(body.max_tokens).toBe(500)
    expect(body.temperature).toBe(0.3)
    expect(body.response_format.type).toBe('json_schema')
    expect(body.usage).toEqual({ include: true })
    // empty assistant turn dropped, reasoning text never sent back
    expect(body.messages).toEqual([
      { role: 'system', content: 's' },
      { role: 'user', content: 'u' },
    ])
  })

  it('json() repairs bad JSON once', async () => {
    fake = fakeOpenRouter({ chunks: textReply('sure! {"name": ') }, { chunks: textReply('```json\n{"name":"Kaushik","city":"Hyderabad"}\n```') })
    const out = await client().json<{ name: string }>({
      model: GENERATION_MODEL,
      messages: [{ role: 'user', content: 'who' }],
      feature: 'test',
      responseSchema: { name: 'p', schema: { type: 'object', required: ['name'] } },
    })
    expect(out).toEqual({ name: 'Kaushik', city: 'Hyderabad' })
    expect(fake.requests[1]!.response_format).toBeUndefined()
  })

  it('maps provider failures to friendly BrainErrors', async () => {
    fake = fakeOpenRouter({ chunks: [], status: 401, errorBody: { error: { message: 'User not found.', code: 401 } } })
    await expect(client().complete({ model: GENERATION_MODEL, messages: [], feature: 't' })).rejects.toMatchObject({
      code: 'provider_error',
      retryable: false,
      message: expect.stringContaining('API key'),
    })
    fake.push({ chunks: [], status: 400, errorBody: { error: { message: 'This model does not exist', code: 400 } } })
    await expect(client().complete({ model: GENERATION_MODEL, messages: [], feature: 't' })).rejects.toMatchObject({ code: 'model_unavailable' })
    fake.push({ chunks: [], status: 400, errorBody: { error: { message: "This endpoint's maximum context length is 8192 tokens", code: 400 } } })
    await expect(client().complete({ model: GENERATION_MODEL, messages: [], feature: 't' })).rejects.toMatchObject({ code: 'context_too_long' })
    // mid-stream error chunk
    fake.push({ chunks: [{ error: { message: 'Rate limit exceeded: free-models-per-day', code: 429 } }] })
    await expect(client().complete({ model: GENERATION_MODEL, messages: [], feature: 't' })).rejects.toMatchObject({ code: 'rate_limited', retryable: false })
  })

  it('aborts via signal', async () => {
    fake = fakeOpenRouter({ chunks: textReply('a b c d e f', { pieces: 6 }), delayMs: 30 })
    const ctrl = new AbortController()
    setTimeout(() => ctrl.abort(), 50)
    await expect(collect(client().stream({ model: GENERATION_MODEL, messages: [], feature: 't', signal: ctrl.signal }))).rejects.toBeInstanceOf(BrainError)
  })

  it('times out a silent stream', async () => {
    fake = fakeOpenRouter({ chunks: textReply('late'), delayMs: 300 })
    const c = new OpenRouterClient({ apiKey: 'k', backoffMs: 1, idleTimeoutMs: 50 })
    fake.push({ chunks: textReply('late'), delayMs: 300 }, { chunks: textReply('late'), delayMs: 300 }, { chunks: textReply('late'), delayMs: 300 })
    await expect(c.complete({ model: GENERATION_MODEL, messages: [], feature: 't' })).rejects.toMatchObject({ message: 'The model stopped responding' })
  })

  it('caches the catalog and maps ModelInfo', async () => {
    fake = fakeOpenRouter()
    const c = client()
    const list = await c.catalog()
    expect(list[0]).toMatchObject({ id: GENERATION_MODEL, provider: 'deepseek', supportsTools: true, pricing: { input: 1, output: 2 }, contextLength: 128000 })
    await c.catalog()
    await c.getModel(GENERATION_MODEL)
  })
})

describe('helpers', () => {
  it('merges reasoning detail fragments', () => {
    const into: Record<string, unknown>[] = []
    mergeReasoningDetails(into, [{ type: 'reasoning.encrypted', data: 'ab', index: 1 }])
    mergeReasoningDetails(into, [{ type: 'reasoning.encrypted', data: 'cd', index: 1 }, { type: 'reasoning.summary', summary: 'S', index: 2 }])
    expect(into).toEqual([
      { type: 'reasoning.encrypted', data: 'abcd', index: 1 },
      { type: 'reasoning.summary', summary: 'S', index: 2 },
    ])
  })

  it('keeps tool-call turns and reasoning_details on the wire', () => {
    const wire = toWireMessages([
      { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'x', arguments: '{}' } }], reasoning_details: [{ type: 'reasoning.text', text: 't' }] },
      { role: 'tool', tool_call_id: '1', content: 'r' },
    ])
    expect(wire[0]).toMatchObject({ content: null, reasoning_details: [{ type: 'reasoning.text', text: 't' }] })
    expect(wire).toHaveLength(2)
  })

  it('parses loose JSON', () => {
    expect(parseLooseJson('Here: {"a":1} thanks', { type: 'object', required: ['a'] })).toEqual({ ok: true, value: { a: 1 } })
    expect(parseLooseJson('{"b":1}', { type: 'object', required: ['a'] })).toEqual({ ok: false, error: 'missing a' })
    expect(parseLooseJson('nope', { type: 'object' }).ok).toBe(false)
  })
})
