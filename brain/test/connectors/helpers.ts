/** Fetch stub for connector tests: match by method + URL regex, answer with JSON (or a Response), record calls. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { vi } from 'vitest'

export interface Recorded {
  method: string
  url: string
  headers: Headers
  body?: string
}

type Handler = (url: URL, init: RequestInit & { bodyText?: string }) => unknown

export function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url).href), 'utf8')) as T
}

export function mockFetch(routes: [string, RegExp, Handler | unknown][]) {
  const calls: Recorded[] = []
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const bodyText = typeof init.body === 'string' ? init.body : init.body instanceof URLSearchParams ? init.body.toString() : undefined
    calls.push({ method, url: url.href, headers: new Headers(init.headers), body: bodyText })
    for (const [m, re, h] of routes) {
      if (m !== method || !re.test(url.href)) continue
      const out = typeof h === 'function' ? await (h as Handler)(url, { ...init, bodyText }) : h
      if (out instanceof Response) return out
      return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ message: `no mock for ${method} ${url.href}` }), { status: 404 })
  })
  vi.stubGlobal('fetch', fn)
  return { calls, fn, bodies: (re: RegExp) => calls.filter((c) => re.test(c.url)).map((c) => (c.body ? (JSON.parse(c.body) as Record<string, unknown>) : undefined)) }
}

export const status = (code: number, body: unknown = {}) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
