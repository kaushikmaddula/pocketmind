/**
 * Calls the Brain's own HTTP API from inside a tool. Tools only get a RunContext, but starting background tasks or
 * schedules needs a RouteContext (createRun, waitUntil, timers). Going through the Durable Object stub gives the new
 * work its own request lifetime instead of piggy-backing on the chat turn that asked for it.
 */
import type { Env } from '../../contracts'

export type SelfFetch = (path: string, init?: RequestInit) => Promise<Response>

let override: SelfFetch | undefined

/** tests (and core, if it prefers an in-process dispatch) can replace the transport */
export function setSelfFetch(fn: SelfFetch | undefined): void {
  override = fn
}

export async function selfFetch(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  if (override) return override(path, init)
  if (!env.BRAIN) throw new Error('BRAIN binding missing')
  const stub = env.BRAIN.get(env.BRAIN.idFromName('owner'))
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${env.OWNER_TOKEN}`)
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  return stub.fetch(new Request(`https://brain.internal${path}`, { ...init, headers }))
}

export async function selfJson<T>(env: Env, path: string, body: unknown): Promise<T> {
  const res = await selfFetch(env, path, { method: 'POST', body: JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } }
  if (!res.ok) throw new Error(data?.error?.message ?? `${path} failed (${res.status})`)
  return data
}
