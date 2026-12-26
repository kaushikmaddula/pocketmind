/** Tiny path router: `/v1/things/:id` params, method matching, 404 vs 405, JSON errors. */
import { recordRequest } from './diagnostic-log'
import { BrainError, type Route, type RouteContext } from '../contracts'
import { errorResponse } from './util'

interface Compiled {
  route: Route
  parts: string[]
}

export interface Match {
  route: Route
  params: Record<string, string>
}

function split(path: string): string[] {
  return path.split('/').filter(Boolean)
}

export class Router {
  private readonly compiled: Compiled[]

  constructor(routes: Route[]) {
    this.compiled = routes.map((route) => ({ route, parts: split(route.path) }))
    // Static segments beat params: '/v1/tasks/active' must win over '/v1/tasks/:id'.
    this.compiled.sort((a, b) => specificity(b.parts) - specificity(a.parts))
  }

  /** `undefined` = no route has this path; `'method'` = the path exists but not for this method. */
  match(method: string, pathname: string): Match | 'method' | undefined {
    const segs = split(pathname)
    let pathMatched = false
    for (const c of this.compiled) {
      const params = matchParts(c.parts, segs)
      if (!params) continue
      pathMatched = true
      if (c.route.method === method || (method === 'HEAD' && c.route.method === 'GET')) return { route: c.route, params }
    }
    return pathMatched ? 'method' : undefined
  }

  async handle(req: Request, ctx: RouteContext): Promise<Response> {
    const url = new URL(req.url)
    const m = this.match(req.method, url.pathname)
    if (m === undefined) return errorResponse(new BrainError('not_found', `No route for ${url.pathname}`, false, 404))
    if (m === 'method') return errorResponse(new BrainError('bad_request', `${req.method} is not allowed on ${url.pathname}`, false, 405))
    const start = Date.now()
    let res: Response
    try {
      res = await m.route.handler(req, m.params, ctx)
    } catch (err) {
      if (!(err instanceof BrainError)) console.error('route error', m.route.path)
      res = errorResponse(err)
    }
    recordRequest(ctx.db, m.route.path, m.route.method, res.status, Date.now() - start)
    return res
  }
}

function specificity(parts: string[]): number {
  // more segments first, then more static segments
  return parts.length * 100 + parts.filter((p) => !p.startsWith(':')).length
}

function matchParts(parts: string[], segs: string[]): Record<string, string> | undefined {
  if (parts.length !== segs.length) return undefined
  const params: Record<string, string> = {}
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    const s = segs[i]!
    if (p.startsWith(':')) {
      try {
        params[p.slice(1)] = decodeURIComponent(s)
      } catch {
        return undefined
      }
    } else if (p !== s) return undefined
  }
  return params
}
