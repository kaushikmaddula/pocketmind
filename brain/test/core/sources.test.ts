import { afterEach, expect, it, vi } from 'vitest'
import { requestExa } from '../../src/tools/util/exa'
import { api } from './helpers'
import type { Env } from '../../src/contracts'

afterEach(() => vi.unstubAllGlobals())

it('requires the owner token for standalone source lookups', async () => {
  const res = await api('/v1/sources', { method: 'POST', headers: { Authorization: 'Bearer denied' }, json: { query: 'public report' } })
  expect(res.status).toBe(401)
})

it('creates valid Workers requests for Exa and never follows redirects with the secret', async () => {
  const requests: Request[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    // Exercise the Worker runtime's real Request constructor, including redirect modes.
    const req = new Request(url, init)
    requests.push(req)
    return Response.json({ results: [] })
  })
  const ctx = { env: { EXA_API_KEY: 'fixture' } as Env, signal: new AbortController().signal }
  await requestExa(ctx, 'search', { query: 'public report' })
  await requestExa(ctx, 'contents', { urls: ['https://example.org/'] })
  expect(requests.map(r => [r.url, r.redirect])).toEqual([
    ['https://api.exa.ai/search', 'manual'],
    ['https://api.exa.ai/contents', 'manual'],
  ])
})
