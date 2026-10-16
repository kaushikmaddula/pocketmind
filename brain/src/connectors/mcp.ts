/**
 * Custom MCP servers over Streamable HTTP (+ optional bearer token). Each server's tools appear as
 * mcp_<server>_<tool>. Risk is "act" (approval every call) unless the server marks the tool read-only
 * (annotations.readOnlyHint) or the owner lists it as read-only when connecting.
 */
import { BrainError, type Db, type Env, type JsonSchema, type RunContext, type Tool, type ToolResult } from '../contracts'
import { clip, errorMessage } from '../agents/lib/ctx'
import { gate, truncate } from './lib'
import { getMeta, getSecret, isConnected } from './store'

export const MCP_PROTOCOL = '2025-06-18'

export interface McpServerSecret {
  name: string
  url: string
  token?: string
}

export interface McpToolDef {
  name: string
  description?: string
  inputSchema?: JsonSchema
  readOnly: boolean
}

export interface McpServerMeta {
  name: string
  host: string
  serverName?: string
  tools: McpToolDef[]
}

export interface McpSecret {
  servers: McpServerSecret[]
}

export interface McpMeta extends Record<string, unknown> {
  servers: McpServerMeta[]
}

interface RpcResponse {
  jsonrpc: '2.0'
  id?: number | string
  result?: Record<string, unknown>
  error?: { code: number; message: string }
}

/** Pulls JSON-RPC messages out of an SSE body. */
export function parseSse(body: string): RpcResponse[] {
  const out: RpcResponse[] = []
  for (const block of body.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n')
    if (!data) continue
    try {
      const v = JSON.parse(data) as RpcResponse | RpcResponse[]
      out.push(...(Array.isArray(v) ? v : [v]))
    } catch {
      /* keep-alive or partial */
    }
  }
  return out
}

export class McpClient {
  private sessionId: string | undefined
  private initialized = false
  private nextId = 1
  serverInfo: { name?: string; version?: string } = {}

  constructor(
    private readonly server: McpServerSecret,
    private readonly signal?: AbortSignal,
  ) {}

  private headers(): Headers {
    const h = new Headers({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': MCP_PROTOCOL })
    if (this.server.token) h.set('authorization', `Bearer ${this.server.token}`)
    if (this.sessionId) h.set('mcp-session-id', this.sessionId)
    return h
  }

  private async post(body: unknown, expectReply: boolean): Promise<RpcResponse | undefined> {
    const timeout = AbortSignal.timeout(60_000)
    const res = await fetch(this.server.url, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout })
    const sid = res.headers.get('mcp-session-id')
    if (sid) this.sessionId = sid
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new BrainError('tool_error', `MCP ${this.server.name}: HTTP ${res.status}${res.status === 401 ? ' (token rejected)' : ''} ${clip(text, 200)}`)
    }
    if (!expectReply) {
      await res.body?.cancel().catch(() => {})
      return undefined
    }
    const type = res.headers.get('content-type') ?? ''
    const text = await res.text()
    const id = (body as { id?: number }).id
    const messages = type.includes('text/event-stream') ? parseSse(text) : (() => {
      const v = JSON.parse(text) as RpcResponse | RpcResponse[]
      return Array.isArray(v) ? v : [v]
    })()
    const reply = messages.find((m) => m.id === id) ?? messages.find((m) => m.result || m.error)
    if (!reply) throw new BrainError('tool_error', `MCP ${this.server.name}: no response`)
    if (reply.error) throw new BrainError('tool_error', `MCP ${this.server.name}: ${reply.error.message}`)
    return reply
  }

  async request(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.initialized) await this.initialize()
    const r = await this.post({ jsonrpc: '2.0', id: this.nextId++, method, ...(params ? { params } : {}) }, true)
    return r?.result ?? {}
  }

  async initialize(): Promise<void> {
    const r = await this.post(
      { jsonrpc: '2.0', id: this.nextId++, method: 'initialize', params: { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: 'PocketMind Brain', version: '2.0.0' } } },
      true,
    )
    this.serverInfo = (r?.result?.serverInfo as { name?: string; version?: string }) ?? {}
    // stateless servers return no session id; that's fine
    this.initialized = true
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' }, false).catch(() => {})
  }

  async listTools(): Promise<{ name: string; description?: string; inputSchema?: JsonSchema; annotations?: { readOnlyHint?: boolean } }[]> {
    const tools: { name: string; description?: string; inputSchema?: JsonSchema; annotations?: { readOnlyHint?: boolean } }[] = []
    let cursor: string | undefined
    for (let i = 0; i < 10; i++) {
      const r = await this.request('tools/list', cursor ? { cursor } : undefined)
      tools.push(...((r.tools as typeof tools) ?? []))
      cursor = r.nextCursor as string | undefined
      if (!cursor) break
    }
    return tools
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const r = await this.request('tools/call', { name, arguments: args })
    const content = (r.content as { type: string; text?: string; resource?: { text?: string; uri?: string } }[] | undefined) ?? []
    const text = content
      .map((c) => (c.type === 'text' ? (c.text ?? '') : c.type === 'resource' ? (c.resource?.text ?? c.resource?.uri ?? '') : `[${c.type} content]`))
      .join('\n')
    const structured = r.structuredContent ? `\n${JSON.stringify(r.structuredContent).slice(0, 3000)}` : ''
    return { content: truncate(text + structured || '(empty result)', 7500), isError: r.isError === true }
  }
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

export function mcpToolName(server: string, tool: string): string {
  return `mcp_${slug(server)}_${slug(tool)}`.slice(0, 64)
}

/** Connect/validate one server: initialize + tools/list. */
export async function probeServer(server: McpServerSecret, readOnlyList: string[], signal?: AbortSignal): Promise<McpServerMeta> {
  if (!/^https:\/\//i.test(server.url) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(server.url)) throw new BrainError('bad_request', 'MCP server URL must be https://', false, 400)
  const client = new McpClient(server, signal)
  await client.initialize()
  const tools = await client.listTools()
  const allRead = readOnlyList.includes('*')
  return {
    name: server.name,
    host: new URL(server.url).host,
    serverName: client.serverInfo.name,
    tools: tools.slice(0, 60).map((t) => ({
      name: t.name,
      description: t.description ? clip(t.description, 900) : undefined,
      inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
      readOnly: allRead || readOnlyList.includes(t.name) || t.annotations?.readOnlyHint === true,
    })),
  }
}

async function serverSecret(env: Env, db: Db, name: string): Promise<McpServerSecret> {
  const s = await getSecret<McpSecret>(env, db, 'custom_mcp')
  const server = s.servers.find((x) => x.name === name)
  if (!server) throw new BrainError('tool_error', `MCP server "${name}" is no longer connected`)
  return server
}

export function mcpTools(db: Db): Tool[] {
  if (!isConnected(db, 'custom_mcp')) return []
  const meta = getMeta<McpMeta>(db, 'custom_mcp')
  const out: Tool[] = []
  for (const server of meta?.servers ?? []) {
    for (const t of server.tools) {
      const name = mcpToolName(server.name, t.name)
      out.push({
        name,
        description: `[${server.name} MCP] ${t.description ?? t.name}`,
        parameters: t.inputSchema ?? { type: 'object', properties: {} },
        risk: t.readOnly ? 'read' : 'act',
        title: () => `${server.name}: ${t.name}`,
        available: (ctx: RunContext) => isConnected(ctx.db, 'custom_mcp'),
        async run(args, ctx) {
          try {
            if (!t.readOnly) {
              const g = await gate(ctx, {
                tool: name,
                risk: 'act',
                title: `Run ${t.name} on ${server.name}`,
                preview: `Call **${t.name}** on the ${server.name} MCP server (${server.host}) with:\n\`\`\`json\n${clip(JSON.stringify(args, null, 2), 3000)}\n\`\`\``,
              })
              if (!g.approved) return g.result
            }
            const client = new McpClient(await serverSecret(ctx.env, ctx.db, server.name), ctx.signal)
            return await client.callTool(t.name, args)
          } catch (err) {
            if (ctx.signal.aborted) throw err
            return { content: `Error: ${errorMessage(err)}`, isError: true }
          }
        },
      })
    }
  }
  return out
}
