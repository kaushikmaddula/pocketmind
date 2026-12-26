import { BrainClient, unwrap } from '../client'
import { BrainError } from '../errors'
import { HttpTransport, normaliseBaseUrl } from '../transport'

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body?: unknown
}

function bodyStream(chunks: string[]) {
  const enc = new TextEncoder()
  let i = 0
  return {
    getReader: () => ({
      read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]!) } : { done: true, value: undefined }),
      cancel: async () => {},
    }),
  }
}

function fakeFetch(respond: (call: Call) => { status?: number; json?: unknown; text?: string; sse?: string[]; url?: string; type?: string }) {
  const calls: Call[] = []
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: unknown }) => {
    const call = { url, method: init.method, headers: init.headers, body: init.body }
    calls.push(call)
    const r = respond(call)
    const status = r.status ?? 200
    const text = r.text ?? (r.json !== undefined ? JSON.stringify(r.json) : '')
    return {
      ok: status >= 200 && status < 300,
      status,
      url: r.url ?? url,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? (r.type ?? (r.json !== undefined ? 'application/json' : 'text/plain')) : null) },
      text: async () => text,
      json: async () => JSON.parse(text),
      body: r.sse ? bodyStream(r.sse) : null,
    }
  }
  return { calls, fetch }
}

function client(respond: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(respond)
  const transport = new HttpTransport('https://brain.example.dev', 'secret-token', { fetch: f.fetch, readFile: async () => new Uint8Array([1, 2, 3]) })
  return { api: new BrainClient(transport), calls: f.calls }
}

describe('normaliseBaseUrl', () => {
  it('adds https and strips trailing slashes and /v1', () => {
    expect(normaliseBaseUrl(' pocketmind-brain.me.workers.dev/ ')).toBe('https://pocketmind-brain.me.workers.dev')
    expect(normaliseBaseUrl('http://localhost:8787/v1/')).toBe('http://localhost:8787')
    expect(normaliseBaseUrl('mock://')).toBe('mock://')
  })
})

describe('BrainClient over HTTP', () => {
  it('sends the bearer token and builds /v1 URLs with queries', async () => {
    const { api, calls } = client(() => ({ json: { items: [], nextCursor: 'n2' } }))
    const page = await api.conversations({ projectId: 'p1', q: 'tea time', cursor: undefined })
    expect(page.nextCursor).toBe('n2')
    expect(calls[0]!.url).toBe('https://brain.example.dev/v1/conversations?projectId=p1&q=tea%20time')
    expect(calls[0]!.headers.Authorization).toBe('Bearer secret-token')
    expect(calls[0]!.method).toBe('GET')
  })

  it('serialises JSON bodies for writes', async () => {
    const { api, calls } = client(() => ({ json: { id: 'm1', text: 'x', kind: 'fact', createdAt: 1, updatedAt: 1 } }))
    await api.addMemory({ text: 'x', kind: 'fact' })
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(calls[0]!.body as string)).toEqual({ text: 'x', kind: 'fact' })
  })

  it('maps protocol error bodies to BrainError codes', async () => {
    const { api } = client(() => ({ status: 402, json: { error: { code: 'budget_exceeded', message: 'Daily cap reached' } } }))
    await expect(api.settings()).rejects.toMatchObject({ code: 'budget_exceeded', message: 'Daily cap reached', status: 402 })
  })

  it('maps a bare 401 to unauthorized', async () => {
    const { api } = client(() => ({ status: 401, text: 'nope' }))
    const err = await api.me().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BrainError)
    expect((err as BrainError).code).toBe('unauthorized')
  })

  it('turns network failures into a retryable network error', async () => {
    const transport = new HttpTransport('https://x.dev', 't', {
      fetch: async () => {
        throw new TypeError('Network request failed')
      },
    })
    const err = (await new BrainClient(transport).me().catch((e: unknown) => e)) as BrainError
    expect(err.code).toBe('network')
    expect(err.retryable).toBe(true)
  })

  it('streams chat events with sequence numbers across split chunks', async () => {
    const { api, calls } = client(() => ({
      sse: ['id: 1\ndata: {"type":"run","runId":"r","conversationId":"c","userMessageId":"u","assistantMessageId":"a"}\n\nid: 2\nda', 'ta: {"type":"text","delta":"Hi"}\n\n: ping\n\nid: 3\ndata: not-json\n\nid: 4\ndata: {"type":"ping"}\n\n'],
    }))
    const seen = []
    for await (const e of api.chat({ text: 'hello', clientRequestId: 'req1' })) seen.push(e)
    expect(seen).toEqual([
      { seq: 1, event: { type: 'run', runId: 'r', conversationId: 'c', userMessageId: 'u', assistantMessageId: 'a' } },
      { seq: 2, event: { type: 'text', delta: 'Hi' } },
      { seq: 4, event: { type: 'ping' } },
    ])
    expect(calls[0]!.headers.Accept).toBe('text/event-stream')
    expect(JSON.parse(calls[0]!.body as string)).toEqual({ text: 'hello', clientRequestId: 'req1' })
  })

  it('resumes a run with ?after=', async () => {
    const { api, calls } = client(() => ({ sse: ['id: 9\ndata: {"type":"ping"}\n\n'] }))
    for await (const _ of api.runEvents('run-1', 8)) void _
    expect(calls[0]!.url).toBe('https://brain.example.dev/v1/runs/run-1/events?after=8')
  })

  it('uploads raw bytes with Content-Type and X-Filename', async () => {
    const { api, calls } = client(() => ({ json: { id: 'att1', kind: 'image', name: 'a b.jpg', mime: 'image/jpeg', size: 3, url: '/v1/attachments/att1' } }))
    const att = await api.upload({ uri: 'file:///x.jpg', name: 'a b.jpg', mime: 'image/jpeg', size: 3 })
    expect(att.id).toBe('att1')
    expect(calls[0]!.headers['Content-Type']).toBe('image/jpeg')
    expect(calls[0]!.headers['X-Filename']).toBe('a%20b.jpg')
    expect(calls[0]!.body).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('resolves attachment URLs with the auth header', () => {
    const { api } = client(() => ({}))
    expect(api.fileSource('/v1/attachments/a1')).toEqual({ uri: 'https://brain.example.dev/v1/attachments/a1', headers: { Authorization: 'Bearer secret-token' } })
    expect(api.fileSource('https://cdn.example.com/i.png')).toEqual({ uri: 'https://cdn.example.com/i.png' })
  })

  it('finds the OAuth provider URL from the followed redirect or a JSON body', async () => {
    const redirect = client(() => ({ text: '<html>', url: 'https://accounts.google.com/o/oauth2/auth?x=1', type: 'text/html' }))
    expect(await redirect.api.oauthStartUrl('google', 'pocketmind://connectors')).toBe('https://accounts.google.com/o/oauth2/auth?x=1')
    expect(redirect.calls[0]!.url).toBe('https://brain.example.dev/v1/connectors/google/oauth/start?return=pocketmind%3A%2F%2Fconnectors')
    const json = client(() => ({ json: { url: 'https://github.com/login/oauth/authorize' } }))
    expect(await json.api.oauthStartUrl('github', 'pocketmind://connectors')).toBe('https://github.com/login/oauth/authorize')
  })

  it('accepts list routes with or without a wrapper', async () => {
    const bare = client(() => ({ json: [{ id: 'p1', name: 'A', createdAt: 1, updatedAt: 1 }] }))
    expect((await bare.api.projects()).projects).toHaveLength(1)
    const wrapped = client(() => ({ json: { items: [{ id: 'l1' }] } }))
    expect((await wrapped.api.library()).items).toHaveLength(1)
    expect(unwrap({ nope: 1 }, 'x')).toEqual([])
  })
})
