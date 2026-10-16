/**
 * Connectors module: GitHub, Vercel, Google, Notion, Telegram, browser agent and custom MCP servers.
 * Tokens are validated on save and stored encrypted (AES-GCM, env.SECRETS_KEY). Tools hide themselves until their
 * connector is connected; every tool that sends, posts, books or changes something asks the owner first.
 */
import type { ConnectorCredentials } from '../../../shared/protocol'
import { BrainError, type BrainModule, type Route } from '../contracts'
import { errorMessage } from '../agents/lib/ctx'
import { badRequest, handle, json } from '../agents/lib/http'
import { googleAuthUrl, googleCallback, type GoogleSecret } from './google'
import { apiFetch } from './lib'
import type { McpMeta, McpSecret } from './mcp'
import { allConnectorTools, def, listConnectors, toConnector } from './registry'
import { CONNECTOR_MIGRATIONS, getRow, getSecret, removeConnection, saveConnection } from './store'
import { telegramRoutes, tg, type TelegramSecret } from './telegram'

function page(title: string, body: string, ok: boolean): Response {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
:root{color-scheme:light dark}body{font:17px/1.5 -apple-system,system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:Canvas;color:CanvasText}
main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.4rem;margin:.5rem 0}p{opacity:.75}.i{font-size:2.5rem}
</style></head><body><main><div class="i" aria-hidden="true">${ok ? '✅' : '⚠️'}</div><h1>${esc(title)}</h1><p>${esc(body)}</p></main></body></html>`
  return new Response(html, { status: ok ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}

async function readCreds(req: Request): Promise<ConnectorCredentials> {
  const body = (await req.json().catch(() => null)) as ConnectorCredentials | null
  if (!body || typeof body !== 'object') throw badRequest('Body must be JSON: { token?, url?, extra? }')
  const extra: Record<string, string> = {}
  for (const [k, v] of Object.entries(body.extra ?? {})) if (typeof v === 'string') extra[k] = v.slice(0, 2000)
  return { token: typeof body.token === 'string' ? body.token : undefined, url: typeof body.url === 'string' ? body.url : undefined, extra }
}

const routes: Route[] = [
  {
    method: 'GET',
    path: '/v1/connectors',
    handler: handle((_req, _p, ctx) => json({ connectors: listConnectors(ctx.env, ctx.db) })),
  },
  {
    method: 'PUT',
    path: '/v1/connectors/:id',
    handler: handle(async (req, p, ctx) => {
      const d = def(p.id ?? '')
      if (d.auth === 'oauth') throw badRequest(`${d.name} connects with sign-in: open /v1/connectors/${d.id}/oauth/start`)
      if (!d.connect) throw badRequest(`${d.name} needs no credentials`)
      const creds = await readCreds(req)
      let conn
      try {
        conn = await d.connect(creds, ctx.env, ctx.db, AbortSignal.timeout(30_000))
      } catch (err) {
        if (err instanceof BrainError && err.code === 'bad_request') throw err
        // validation failed at the provider: tell the owner exactly why, store nothing
        throw new BrainError('bad_request', `Could not connect ${d.name}: ${errorMessage(err)}`, false, 400)
      }
      await saveConnection(ctx.env, ctx.db, d.id, conn, ctx.now().getTime())
      return json(toConnector(d, ctx.env, ctx.db))
    }),
  },
  {
    method: 'DELETE',
    path: '/v1/connectors/:id',
    handler: handle(async (req, p, ctx) => {
      const d = def(p.id ?? '')
      const row = getRow(ctx.db, d.id)
      if (!row) return json({ ok: true })
      const name = new URL(req.url).searchParams.get('name')
      if (d.id === 'custom_mcp' && name) {
        const secret = await getSecret<McpSecret>(ctx.env, ctx.db, 'custom_mcp')
        const servers = secret.servers.filter((s) => s.name !== name)
        const metaServers = ((row.meta as McpMeta).servers ?? []).filter((s) => s.name !== name)
        if (servers.length) {
          await saveConnection(ctx.env, ctx.db, 'custom_mcp', { secret: { servers }, account: metaServers.map((s) => `${s.name} (${s.tools.length} tools)`).join(', '), meta: { servers: metaServers } }, ctx.now().getTime())
          return json({ ok: true })
        }
      }
      // best-effort cleanup at the provider so nothing keeps calling us / keeps access
      try {
        if (d.id === 'telegram') await tg((await getSecret<TelegramSecret>(ctx.env, ctx.db, 'telegram')).token, 'deleteWebhook', {})
        if (d.id === 'google') {
          const s = await getSecret<GoogleSecret>(ctx.env, ctx.db, 'google')
          await apiFetch('Google', `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(s.refreshToken)}`, { method: 'POST' })
        }
      } catch (err) {
        console.warn('provider cleanup failed', d.id, errorMessage(err))
      }
      removeConnection(ctx.db, d.id)
      return json({ ok: true })
    }),
  },
  {
    method: 'GET',
    path: '/v1/connectors/:id/oauth/start',
    handler: handle(async (req, p, ctx) => {
      const d = def(p.id ?? '')
      if (d.id !== 'google') throw badRequest(`${d.name} does not use sign-in`)
      const url = await googleAuthUrl(ctx.env, ctx.kv('connectors'), ctx.now().getTime())
      // the app fetches this with its bearer token; ?format=json gives it the URL to open in an auth session
      if (new URL(req.url).searchParams.get('format') === 'json') return json({ url })
      return new Response(null, { status: 302, headers: { location: url, 'cache-control': 'no-store' } })
    }),
  },
  {
    method: 'GET',
    path: '/v1/connectors/:id/oauth/callback',
    // Google redirects the browser here: no bearer token; the single-use state proves it's our flow
    auth: false,
    handler: async (req, p, ctx) => {
      if (p.id !== 'google') return page('Unknown connector', 'This sign-in link is not for PocketMind.', false)
      try {
        const conn = await googleCallback(ctx.env, ctx.kv('connectors'), new URL(req.url).searchParams, ctx.now().getTime())
        await saveConnection(ctx.env, ctx.db, 'google', conn, ctx.now().getTime())
        const missing = (conn.meta.missingScopes as string[]).length
        return page(
          'Google connected',
          missing ? `Connected as ${conn.account}, but some permissions were not granted, so a few Google tools won't work. You can return to PocketMind.` : `Connected as ${conn.account}. You can close this and return to PocketMind.`,
          true,
        )
      } catch (err) {
        return page('Google not connected', errorMessage(err), false)
      }
    },
  },
  ...telegramRoutes,
]

export const connectors: BrainModule = {
  name: 'connectors',
  migrations: CONNECTOR_MIGRATIONS,
  routes,
  tools: (ctx) => allConnectorTools(ctx.db),
}
