/** The connector catalogue: what each connector is, how it authenticates, how to validate it, and its tools. */
import type { Connector, ConnectorCredentials, ConnectorId } from '../../../shared/protocol'
import { BrainError, type Db, type Env, type Tool } from '../contracts'
import { cockpitTools } from './cockpit'
import { connectGithub, githubTools } from './github'
import { googleTools } from './google'
import { mcpTools, probeServer, slug, type McpMeta, type McpSecret, type McpServerSecret } from './mcp'
import { connectNotion, notionTools } from './notion'
import { connectTelegram, pairingLink, telegramTools, type TelegramMeta } from './telegram'
import { allRows, getRow, getSecret } from './store'
import { connectVercel, vercelTools } from './vercel'

export interface Connection {
  secret: unknown
  account?: string
  meta?: Record<string, unknown>
}

export interface ConnectorDef {
  id: ConnectorId
  name: string
  description: string
  auth: Connector['auth']
  /** static tool list (custom MCP is dynamic) */
  tools: () => Tool[]
  /** validates credentials against the provider and returns what to store */
  connect?: (creds: ConnectorCredentials, env: Env, db: Db, signal?: AbortSignal) => Promise<Connection>
  /** connectors without credentials (browser) report their own status */
  status?: (env: Env) => Pick<Connector, 'status' | 'account' | 'error'>
}

function requireToken(c: ConnectorCredentials): string {
  const t = c.token?.trim()
  if (!t) throw new BrainError('bad_request', 'Paste a token first', false, 400)
  if (t.length > 4096) throw new BrainError('bad_request', 'That token is too long', false, 400)
  return t
}

const toolCache = new Map<ConnectorId, Tool[]>()
const cached = (id: ConnectorId, make: () => Tool[]) => () => {
  let t = toolCache.get(id)
  if (!t) {
    t = make()
    toolCache.set(id, t)
  }
  return t
}

export const CONNECTORS: ConnectorDef[] = [
  {
    id: 'github',
    name: 'GitHub',
    description: 'Repos, pull requests, issues and failing CI. Opens issues and comments with your approval.',
    auth: 'token',
    tools: cached('github', () => [...githubTools(), ...cockpitTools()]),
    connect: (c, _env, _db, signal) => connectGithub(requireToken(c), signal),
  },
  {
    id: 'vercel',
    name: 'Vercel',
    description: 'Projects, deployments and build logs. Redeploys with your approval.',
    auth: 'token',
    tools: cached('vercel', vercelTools),
    connect: (c, _env, _db, signal) => connectVercel(requireToken(c), c.extra?.teamId, signal),
  },
  {
    id: 'google',
    name: 'Google',
    description: 'Gmail, Calendar and Drive. Drafts and sends email and creates events with your approval.',
    auth: 'oauth',
    tools: cached('google', googleTools),
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search and read pages shared with the integration; create pages with your approval.',
    auth: 'token',
    tools: cached('notion', notionTools),
    connect: (c, _env, _db, signal) => connectNotion(requireToken(c), signal),
  },
  {
    id: 'telegram',
    name: 'Telegram',
    description: 'Chat with your Brain from Telegram, and get alerts there.',
    auth: 'token',
    tools: cached('telegram', telegramTools),
    connect: (c, env, _db, signal) => connectTelegram(env, requireToken(c), c.extra?.chatId, signal),
  },
  {
    id: 'browser',
    name: 'Exa Research',
    description: 'Search public sources and read links through Exa. Only submit queries and links suitable for a search provider.',
    auth: 'none',
    // The tools module owns web_search and web_fetch. Avoid duplicate tools and never register direct browsing.
    tools: () => [],
    status: (env) => (env.EXA_API_KEY?.trim() ? { status: 'connected', account: 'Exa' } : { status: 'not_connected', error: 'Set EXA_API_KEY on the Brain.' }),
  },
  {
    id: 'custom_mcp',
    name: 'Custom MCP servers',
    description: 'Connect any remote MCP server (Streamable HTTP). Its tools ask for approval unless marked read-only.',
    auth: 'token',
    tools: () => [],
    connect: connectMcp,
  },
]

export const CONNECTOR_IDS = CONNECTORS.map((c) => c.id)

export function def(id: string): ConnectorDef {
  const d = CONNECTORS.find((c) => c.id === id)
  if (!d) throw new BrainError('not_found', `Unknown connector "${id}"`, false, 404)
  return d
}

/** Adds or replaces one MCP server (by name) in the custom_mcp connector; DELETE ?name= removes one. */
async function connectMcp(c: ConnectorCredentials, env: Env, db: Db, signal?: AbortSignal): Promise<Connection> {
  const url = c.url?.trim()
  if (!url) throw new BrainError('bad_request', 'Add the MCP server URL', false, 400)
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new BrainError('bad_request', 'That is not a valid URL', false, 400)
  }
  const name = slug(c.extra?.name || parsed.hostname.split('.').slice(-2, -1)[0] || 'server').slice(0, 24) || 'server'
  const readOnly = (c.extra?.readOnly ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const server: McpServerSecret = { name, url, token: c.token?.trim() || undefined }
  const meta = await probeServer(server, readOnly, signal)

  const row = getRow(db, 'custom_mcp')
  const existing = row?.secret ? await getSecret<McpSecret>(env, db, 'custom_mcp').catch(() => ({ servers: [] })) : { servers: [] }
  const servers = [...existing.servers.filter((s) => s.name !== name), server]
  const metaServers = [...(((row?.meta as McpMeta | undefined)?.servers ?? []).filter((s) => s.name !== name)), meta]
  return {
    secret: { servers } satisfies McpSecret,
    account: metaServers.map((s) => `${s.name} (${s.tools.length} tools)`).join(', '),
    meta: { servers: metaServers } satisfies McpMeta,
  }
}

export function toConnector(d: ConnectorDef, env: Env, db: Db): Connector {
  const row = getRow(db, d.id)
  const tools = d.id === 'custom_mcp' ? mcpTools(db).map((t) => t.name) : d.tools().map((t) => t.name)
  const base: Connector = { id: d.id, name: d.name, description: d.description, auth: d.auth, status: 'not_connected', tools }
  if (d.status) return { ...base, ...d.status(env) }
  if (!row) {
    if (d.id === 'google' && (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)) return { ...base, error: 'Needs a Google OAuth client first (see docs/GOOGLE-SETUP.md)' }
    return base
  }
  let account = row.account
  if (d.id === 'telegram') {
    const link = pairingLink(row.meta as TelegramMeta)
    if (link) account = `${account?.split(' — ')[0] ?? ''} — not paired yet: open ${link}`
  }
  return { ...base, status: row.status, account, error: row.error, connectedAt: row.connectedAt }
}

export function listConnectors(env: Env, db: Db): Connector[] {
  return CONNECTORS.map((d) => toConnector(d, env, db))
}

/** Every connector tool; each one's available() hides it until connected. */
export function allConnectorTools(db: Db): Tool[] {
  return [...CONNECTORS.flatMap((d) => d.tools()), ...mcpTools(db)]
}

export { allRows }
