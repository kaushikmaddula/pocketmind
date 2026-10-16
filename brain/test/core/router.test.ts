import { describe, expect, it } from 'vitest'
import type { Route, RouteContext } from '../../src/contracts'
import { BrainError } from '../../src/contracts'
import { Router } from '../../src/core/router'

const ok = (name: string): Route['handler'] => (_req, params) => Response.json({ name, params })

describe('Router', () => {
  const router = new Router([
    { method: 'GET', path: '/v1/tasks/:id', handler: ok('task') },
    { method: 'GET', path: '/v1/tasks/active', handler: ok('active') },
    { method: 'POST', path: '/v1/tasks/:id/cancel', handler: ok('cancel') },
    { method: 'DELETE', path: '/v1/tasks/:id', handler: ok('delete') },
    {
      method: 'GET',
      path: '/v1/boom',
      handler: () => {
        throw new BrainError('budget_exceeded', 'over', false, 402)
      },
    },
    {
      method: 'GET',
      path: '/v1/crash',
      handler: () => {
        throw new Error('kaput')
      },
    },
  ])
  const ctx = {} as RouteContext
  const call = (method: string, path: string) => router.handle(new Request(`https://x${path}`, { method }), ctx)

  it('extracts and decodes path params', async () => {
    expect(await (await call('GET', '/v1/tasks/a%20b')).json()).toEqual({ name: 'task', params: { id: 'a b' } })
  })

  it('prefers static segments over params', async () => {
    expect(((await (await call('GET', '/v1/tasks/active')).json()) as { name: string }).name).toBe('active')
  })

  it('matches by method', async () => {
    expect(((await (await call('DELETE', '/v1/tasks/1')).json()) as { name: string }).name).toBe('delete')
    expect(((await (await call('POST', '/v1/tasks/1/cancel')).json()) as { name: string }).name).toBe('cancel')
  })

  it('404s unknown paths and 405s known paths with the wrong method', async () => {
    expect((await call('GET', '/v1/nothing')).status).toBe(404)
    const res = await call('PUT', '/v1/tasks/1')
    expect(res.status).toBe(405)
    expect(await res.json()).toEqual({ error: { code: 'bad_request', message: expect.stringContaining('PUT') } })
  })

  it('turns BrainError into its status and unknown errors into 500 internal', async () => {
    const b = await call('GET', '/v1/boom')
    expect(b.status).toBe(402)
    expect(await b.json()).toEqual({ error: { code: 'budget_exceeded', message: 'over' } })
    const c = await call('GET', '/v1/crash')
    expect(c.status).toBe(500)
    expect(((await c.json()) as { error: { code: string } }).error.code).toBe('internal')
  })
})
