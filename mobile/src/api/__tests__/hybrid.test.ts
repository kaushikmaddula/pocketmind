import { BrainError } from '../errors'
import { familyOf, HybridTransport, isMissingRoute, useDemoFamilies } from '../hybrid-transport'
import type { StreamEvent, Transport } from '../transport'

function fake(kind: 'real' | 'demo', missing: string[]): Transport & { calls: string[] } {
  const calls: string[] = []
  return {
    kind: 'http',
    label: kind,
    calls,
    async request<T>(_m: string, path: string) {
      calls.push(path)
      if (missing.some((f) => path.startsWith(`/${f}`))) throw new BrainError('not_found', `No route for /v1${path}`, 404)
      if (path === '/conversations/gone') throw new BrainError('not_found', 'Conversation not found', 404)
      return { from: kind } as T
    },
    async *stream(_m: string, path: string): AsyncIterable<StreamEvent> {
      calls.push(path)
      if (missing.some((f) => path.startsWith(`/${f}`))) throw new BrainError('not_found', `No route for /v1${path}`, 404)
      yield { seq: 1, event: { type: 'text', delta: kind } }
    },
    upload: async () => ({ id: 'a', kind: 'file', name: 'x', mime: 'x', size: 1, url: '/v1/attachments/a' }),
    fileSource: (url: string) => ({ uri: url }),
    oauthStartUrl: async () => null,
  }
}

describe('HybridTransport', () => {
  beforeEach(() => useDemoFamilies.setState({ families: {} }))

  it('detects missing routes vs missing resources', () => {
    expect(isMissingRoute(new BrainError('not_found', 'No route for /v1/memories'))).toBe(true)
    expect(isMissingRoute(new BrainError('not_found', 'Conversation not found'))).toBe(false)
    expect(familyOf('/memories/abc?x=1')).toBe('memories')
  })

  it('serves undeployed families from the demo Brain and remembers it', async () => {
    let now = 1000
    const real = fake('real', ['memories', 'tasks'])
    const demo = fake('demo', [])
    const t = new HybridTransport(real, () => demo, () => now)
    expect(await t.request('GET', '/settings')).toEqual({ from: 'real' })
    expect(await t.request('GET', '/memories')).toEqual({ from: 'demo' })
    expect(await t.request('PATCH', '/memories/m1')).toEqual({ from: 'demo' })
    expect(real.calls.filter((p) => p.startsWith('/memories'))).toHaveLength(1)
    expect(Object.keys(useDemoFamilies.getState().families)).toEqual(['memories'])
    // after the retry window the real Brain is asked again
    now += 6 * 60_000
    await t.request('GET', '/memories')
    expect(real.calls.filter((p) => p.startsWith('/memories'))).toHaveLength(2)
  })

  it('passes resource 404s through', async () => {
    const t = new HybridTransport(fake('real', []), () => fake('demo', []))
    await expect(t.request('GET', '/conversations/gone')).rejects.toMatchObject({ message: 'Conversation not found' })
  })

  it('falls back for streams that have no route', async () => {
    const t = new HybridTransport(fake('real', ['tasks']), () => fake('demo', []))
    const out: StreamEvent[] = []
    for await (const e of t.stream('GET', '/tasks/t1/events')) out.push(e)
    expect(out[0]?.event).toEqual({ type: 'text', delta: 'demo' })
  })
})
