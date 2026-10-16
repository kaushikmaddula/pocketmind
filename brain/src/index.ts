/**
 * Worker entry: CORS, owner bearer-token auth (constant-time), then everything goes to the single Brain DO.
 * `/v1/health` and module routes marked `auth: false` (e.g. OAuth callbacks) skip auth.
 */
import type { Env } from './contracts'
import { modules } from './modules'
import { Router } from './core/router'
import { VERSION, errorResponse, json } from './core/util'
import { BrainError } from './contracts'

export { Brain } from './core/brain'

const ALLOWED_ORIGINS = new Set(['https://pocketmind-omega.vercel.app'])
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/** Only public module routes matter here; core's only public route is /v1/health. */
const publicRoutes = new Router(modules.flatMap((m) => m.routes.filter((r) => r.auth === false)))

function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin || !(ALLOWED_ORIGINS.has(origin) || LOCAL_ORIGIN.test(origin))) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Filename, Last-Event-ID',
    'Access-Control-Expose-Headers': 'X-Run-Id',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

const encoder = new TextEncoder()

/** Constant-time token check (hashing first equalizes lengths). */
export async function tokenMatches(given: string, expected: string): Promise<boolean> {
  if (!expected) return false
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(given)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ])
  return crypto.subtle.timingSafeEqual(a, b)
}

function withCors(res: Response, cors: Record<string, string>): Response {
  if (!Object.keys(cors).length) return res
  const out = new Response(res.body, res)
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v)
  return out
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const cors = corsHeaders(request.headers.get('Origin'))
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    if (url.pathname === '/v1/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      return withCors(json({ ok: true, version: VERSION }), cors)
    }

    const isPublic = typeof publicRoutes.match(request.method, url.pathname) === 'object'
    if (!isPublic) {
      const header = request.headers.get('Authorization') ?? ''
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
      if (!token || !(await tokenMatches(token, env.OWNER_TOKEN ?? ''))) {
        return withCors(errorResponse(new BrainError('unauthorized', 'Missing or wrong owner token', false, 401)), cors)
      }
    }

    try {
      const stub = env.BRAIN.get(env.BRAIN.idFromName('owner'))
      const res = await stub.fetch(request)
      return withCors(res, cors)
    } catch (err) {
      console.error('brain unavailable', err)
      return withCors(errorResponse(new BrainError('internal', 'The Brain is restarting, try again in a moment', true, 503)), cors)
    }
  },
} satisfies ExportedHandler<Env>
