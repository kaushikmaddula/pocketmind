// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../api/sync'
import { BlobStoreSuspendedError, calls, cdn, faults, resetStore, store } from './fakeBlob'

vi.mock('@vercel/blob', async () => (await import('./fakeBlob')).fakeBlobModule)

const ID = 'a'.repeat(32)
const KEY = '1'.repeat(64)
const OTHER_KEY = '2'.repeat(64)

/** The handler caches the registry for a minute; jump the clock so every test starts cold. */
let clock = Date.UTC(2026, 9, 10)
beforeEach(() => {
  resetStore()
  clock += 3_600_000
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  // these tests exercise multi-slot behaviour; production defaults to a single owner slot
  vi.stubEnv('SYNC_MAX_IDS', '3')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('single-owner default', () => {
  it('allows exactly one backup id unless SYNC_MAX_IDS raises it', async () => {
    vi.stubEnv('SYNC_MAX_IDS', '')
    expect((await call('POST', { op: 'register', id: ID })).status).toBe(201)
    expect((await call('POST', { op: 'register', id: 'b'.repeat(32) })).status).toBe(403)
    // the owner can still re-register (e.g. a fresh install restoring with the same code)
    expect((await call('POST', { op: 'register', id: ID })).status).toBe(200)
  })
})

function call(method: string, params: Record<string, string>, opts: { key?: string | null; body?: Uint8Array<ArrayBuffer>; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers }
  const key = opts.key === undefined ? KEY : opts.key
  if (key) headers.authorization = `Bearer ${key}`
  return handler.fetch(new Request(`https://pm.test/api/sync?${new URLSearchParams(params).toString()}`, { method, headers, body: opts.body }))
}

const envelope = (n = 40, fill = 7) => {
  const b = new Uint8Array(n).fill(fill)
  b[0] = 1
  return b
}

async function registered(id = ID, key = KEY) {
  const res = await call('POST', { op: 'register', id }, { key })
  expect(res.status).toBeLessThan(300)
}

describe('POST ?op=register', () => {
  it('claims an id once and accepts the same key again', async () => {
    expect((await call('POST', { op: 'register', id: ID })).status).toBe(201)
    expect((await call('POST', { op: 'register', id: ID })).status).toBe(200)
    const registry = JSON.parse(new TextDecoder().decode(store.get('registry.json')!.bytes)) as { ids: Record<string, { h: string }> }
    expect(Object.keys(registry.ids)).toEqual([ID])
    // only a hash of the key is stored
    expect(registry.ids[ID]!.h).toMatch(/^[0-9a-f]{64}$/)
    expect(registry.ids[ID]!.h).not.toBe(KEY)
    expect(store.get('registry.json')!.options).toMatchObject({ access: 'private', addRandomSuffix: false })
  })

  it('refuses the same id with another key, and a 4th id', async () => {
    await registered()
    expect((await call('POST', { op: 'register', id: ID }, { key: OTHER_KEY })).status).toBe(403)
    await registered('b'.repeat(32))
    await registered('c'.repeat(32))
    const full = await call('POST', { op: 'register', id: 'd'.repeat(32) })
    expect(full.status).toBe(403)
    expect(await full.json()).toEqual({ error: 'registry_full' })
  })

  it('answers a full registry without touching the origin again', async () => {
    for (const c of ['a', 'b', 'c']) await registered(c.repeat(32))
    const before = calls.put
    for (let i = 0; i < 5; i++) expect((await call('POST', { op: 'register', id: 'e'.repeat(32) })).status).toBe(403)
    expect(calls.put).toBe(before)
    expect(calls.getOptions.filter((o) => o.pathname === 'registry.json' && o.useCache === false)).toHaveLength(3)
  })

  it('trusts its own fresh claim over a lagging cached registry, and checks unknown ids without origin reads', async () => {
    store.set('registry.json', { bytes: new TextEncoder().encode('{"v":1,"ids":{}}'), etag: '"old"', contentType: 'application/json', options: {} })
    cdn.set('registry.json', store.get('registry.json')!)
    await registered()
    clock += 61_000 // this instance's memory copy expired; the CDN still serves the old registry
    expect((await call('PUT', { id: ID, name: 'snapshot.0' }, { body: envelope() })).status).toBe(200)

    const originReads = () => calls.getOptions.filter((o) => o.pathname === 'registry.json' && o.useCache === false).length
    const before = originReads()
    for (let i = 0; i < 5; i++) expect((await call('GET', { id: `${i}`.repeat(32), name: 'snapshot.0' })).status).toBe(404)
    expect(originReads()).toBe(before)
  })

  it('validates the id, the key and the op', async () => {
    expect((await call('POST', { op: 'register', id: 'XYZ' })).status).toBe(400)
    expect((await call('POST', { op: 'register', id: ID }, { key: null })).status).toBe(401)
    expect((await call('POST', { op: 'register', id: ID }, { key: 'short' })).status).toBe(401)
    expect((await call('POST', { op: 'nope', id: ID })).status).toBe(400)
  })
})

describe('PUT / GET', () => {
  it('stores private, overwritable objects under the namespace and streams them back with an ETag', async () => {
    await registered()
    const res = await call('PUT', { id: ID, name: 'snapshot.0' }, { body: envelope() })
    expect(res.status).toBe(200)
    const { etag } = (await res.json()) as { etag: string }
    const stored = store.get(`sync/${ID}/snapshot.0`)!
    expect(stored.options).toMatchObject({ access: 'private', addRandomSuffix: false, allowOverwrite: true })

    const got = await call('GET', { id: ID, name: 'snapshot.0' })
    expect(got.status).toBe(200)
    expect(got.headers.get('etag')).toBe(etag)
    expect(got.headers.get('cache-control')).toBe('private, no-store')
    expect(got.headers.get('access-control-allow-origin')).toBeNull()
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(envelope())
    // snapshots are overwritten in place, so they skip the CDN cache
    expect(calls.getOptions.at(-1)).toMatchObject({ pathname: `sync/${ID}/snapshot.0`, useCache: false })

    const unchanged = await call('GET', { id: ID, name: 'snapshot.0' }, { headers: { 'if-none-match': etag } })
    expect(unchanged.status).toBe(304)
    expect(await unchanged.text()).toBe('')
  })

  it('serves attachments through the CDN cache and 404s missing objects', async () => {
    await registered()
    await call('PUT', { id: ID, name: 'att/abc-1' }, { body: envelope() })
    expect((await call('GET', { id: ID, name: 'att/abc-1' })).status).toBe(200)
    expect(calls.getOptions.at(-1)).toMatchObject({ useCache: true })
    const missing = await call('GET', { id: ID, name: 'att/nope' })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'not_found' })
  })

  it('requires the registered key', async () => {
    await registered()
    expect((await call('PUT', { id: ID, name: 'snapshot.0' }, { body: envelope(), key: OTHER_KEY })).status).toBe(403)
    expect((await call('GET', { id: ID, name: 'snapshot.0' }, { key: OTHER_KEY })).status).toBe(403)
    expect((await call('GET', { id: ID, name: 'snapshot.0' }, { key: null })).status).toBe(401)
    const unknown = await call('GET', { id: 'f'.repeat(32), name: 'snapshot.0' })
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({ error: 'unknown_id' })
    expect([...store.keys()].filter((k) => k.startsWith('sync/'))).toEqual([])
  })

  it('accepts only known object names', async () => {
    await registered()
    for (const name of ['snapshot.16', 'snapshot.-1', 'snapshot.00', 'att/../x', 'att/a/b', 'att/', `att/${'x'.repeat(65)}`, 'registry.json', '../registry.json', '']) {
      expect((await call('PUT', { id: ID, name }, { body: envelope() })).status, name).toBe(400)
    }
    for (const name of ['snapshot.0', 'snapshot.9', 'snapshot.15', `att/${'x'.repeat(64)}`, 'att/A_b-9']) {
      expect((await call('PUT', { id: ID, name }, { body: envelope() })).status, name).toBe(200)
    }
  })

  it('rejects bodies over 4 MB and anything that isn’t an encrypted envelope', async () => {
    await registered()
    const big = await call('PUT', { id: ID, name: 'snapshot.1' }, { body: envelope(4 * 1024 * 1024 + 1) })
    expect(big.status).toBe(413)
    expect((await call('PUT', { id: ID, name: 'snapshot.1' }, { body: envelope(4 * 1024 * 1024) })).status).toBe(200)
    expect((await call('PUT', { id: ID, name: 'snapshot.2' }, { body: new TextEncoder().encode('{"plain":"json"}') })).status).toBe(400)
    expect((await call('PUT', { id: ID, name: 'snapshot.2' }, { body: envelope(10) })).status).toBe(400)
    expect(store.has(`sync/${ID}/snapshot.2`)).toBe(false)
  })
})

describe('DELETE', () => {
  it('removes the namespace and frees the claim, leaving other namespaces alone', async () => {
    const other = 'b'.repeat(32)
    await registered()
    await registered(other, OTHER_KEY)
    await call('PUT', { id: ID, name: 'snapshot.0' }, { body: envelope() })
    await call('PUT', { id: ID, name: 'att/x' }, { body: envelope() })
    expect((await call('PUT', { id: other, name: 'snapshot.0' }, { body: envelope() })).status).toBe(403)
    expect((await call('PUT', { id: other, name: 'snapshot.0' }, { body: envelope(), key: OTHER_KEY })).status).toBe(200)

    expect((await call('DELETE', { id: ID }, { key: OTHER_KEY })).status).toBe(403)
    expect((await call('DELETE', { id: ID })).status).toBe(200)
    expect([...store.keys()].filter((k) => k.startsWith(`sync/${ID}/`))).toEqual([])
    expect(store.has(`sync/${other}/snapshot.0`)).toBe(true)
    const registry = JSON.parse(new TextDecoder().decode(store.get('registry.json')!.bytes)) as { ids: Record<string, unknown> }
    expect(Object.keys(registry.ids)).toEqual([other])
    // the freed slot can be claimed again
    expect((await call('POST', { op: 'register', id: ID })).status).toBe(201)
  })
})

it('rejects other methods', async () => {
  const res = await call('PATCH', { id: ID })
  expect(res.status).toBe(405)
})

it('maps storage failures to a generic error without logging keys or bodies', async () => {
  await registered()
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  faults.put = new Error(`boom ${KEY}`)
  const res = await call('PUT', { id: ID, name: 'snapshot.0' }, { body: envelope() })
  expect(res.status).toBe(502)
  expect(await res.json()).toEqual({ error: 'storage' })
  expect(spy).toHaveBeenCalled()
  for (const args of spy.mock.calls) expect(JSON.stringify(args)).not.toContain(KEY)

  faults.put = new BlobStoreSuspendedError()
  const suspended = await call('PUT', { id: ID, name: 'snapshot.0' }, { body: envelope() })
  expect(suspended.status).toBe(503)
  expect(await suspended.json()).toEqual({ error: 'suspended' })
})
