import { describe, expect, it } from 'vitest'
import { tokenMatches } from '../../src/index'
import { BASE, api, worker } from './helpers'

describe('worker auth + CORS', () => {
  it('serves /v1/health without a token', async () => {
    const res = await worker.fetch(new Request(`${BASE}/v1/health`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, version: expect.any(String) })
  })

  it('rejects a missing token with 401 JSON', async () => {
    const res = await worker.fetch(new Request(`${BASE}/v1/me`))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: { code: 'unauthorized', message: expect.any(String) } })
  })

  it('rejects a wrong token', async () => {
    const res = await api('/v1/me', { headers: { Authorization: 'Bearer nope' } })
    expect(res.status).toBe(401)
  })

  it('accepts the owner token and forwards to the Brain', async () => {
    const res = await api('/v1/me')
    expect(res.status).toBe(200)
    const me = (await res.json()) as { timezone: string; protocol: number; features: string[] }
    expect(me.timezone).toBe('Asia/Kolkata')
    expect(me.protocol).toBe(1)
    expect(me.features).toContain('chat')
    expect(me.features).toContain('files:sqlite')
  })

  it('answers CORS preflight for the web app and localhost only', async () => {
    const ok = await worker.fetch(
      new Request(`${BASE}/v1/chat`, { method: 'OPTIONS', headers: { Origin: 'https://pocketmind-omega.vercel.app' } }),
    )
    expect(ok.status).toBe(204)
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://pocketmind-omega.vercel.app')
    const local = await worker.fetch(new Request(`${BASE}/v1/chat`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:8081' } }))
    expect(local.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:8081')
    const evil = await worker.fetch(new Request(`${BASE}/v1/chat`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }))
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('compares tokens in constant time without length leaks', async () => {
    expect(await tokenMatches('abc', 'abc')).toBe(true)
    expect(await tokenMatches('abc', 'abcd')).toBe(false)
    expect(await tokenMatches('', '')).toBe(false)
  })

  it('returns JSON 404 / 405 for unknown routes and methods', async () => {
    const nf = await api('/v1/nope')
    expect(nf.status).toBe(404)
    expect(((await nf.json()) as { error: { code: string } }).error.code).toBe('not_found')
    const na = await api('/v1/settings', { method: 'DELETE' })
    expect(na.status).toBe(405)
  })
})
