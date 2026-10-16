/** Vercel (access token): projects, deployments with state, build logs on failure, redeploy with approval. */
import type { Db, Env, RunContext, Tool } from '../contracts'
import { clip } from '../agents/lib/ctx'
import { apiJson, argNum, argStr, gate, relTime, safeTool, truncate } from './lib'
import { getSecret, isConnected } from './store'

const API = 'https://api.vercel.com'
const P = 'Vercel'

export interface VercelSecret {
  token: string
  /** team scope (the user's default team when they have one) */
  teamId?: string
}

export interface VDeployment {
  uid: string
  name: string
  projectId?: string
  url: string
  created: number
  state?: string
  readyState?: string
  target?: string | null
  inspectorUrl?: string
  errorMessage?: string
  meta?: Record<string, string | undefined>
  creator?: { username?: string }
}

export interface VProject {
  id: string
  name: string
  framework?: string | null
  updatedAt?: number
  link?: { type?: string; org?: string; repo?: string; productionBranch?: string }
  latestDeployments?: { uid?: string; id?: string; readyState?: string; createdAt?: number; target?: string | null; url?: string }[]
  targets?: Record<string, { readyState?: string; url?: string; createdAt?: number } | undefined>
}

/** States that mean "this didn't ship". BLOCKED = Vercel refused to build (e.g. unknown commit author). */
export const FAILED_STATES = new Set(['ERROR', 'BLOCKED', 'CANCELED'])

export class Vercel {
  constructor(
    private readonly token: string,
    readonly teamId: string | undefined,
    private readonly signal?: AbortSignal,
  ) {}

  private url(path: string): string {
    if (!this.teamId) return `${API}${path}`
    return `${API}${path}${path.includes('?') ? '&' : '?'}teamId=${encodeURIComponent(this.teamId)}`
  }

  get<T>(path: string): Promise<T> {
    return apiJson<T>(P, this.url(path), { headers: { authorization: `Bearer ${this.token}` } }, this.signal)
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return apiJson<T>(P, this.url(path), { method: 'POST', headers: { authorization: `Bearer ${this.token}` }, body, timeoutMs: 30_000 }, this.signal)
  }

  async projects(limit = 50): Promise<VProject[]> {
    return (await this.get<{ projects: VProject[] }>(`/v9/projects?limit=${limit}`)).projects
  }

  async deployments(opts: { projectId?: string; limit?: number; state?: string; target?: string } = {}): Promise<VDeployment[]> {
    const q = new URLSearchParams({ limit: String(opts.limit ?? 20) })
    if (opts.projectId) q.set('projectId', opts.projectId)
    if (opts.state) q.set('state', opts.state)
    if (opts.target) q.set('target', opts.target)
    return (await this.get<{ deployments: VDeployment[] }>(`/v6/deployments?${q}`)).deployments
  }

  deployment(idOrUrl: string): Promise<VDeployment & { id: string; errorCode?: string; errorStep?: string; project?: { id: string; name: string } }> {
    return this.get(`/v13/deployments/${encodeURIComponent(idOrUrl)}`)
  }

  /** Build output lines (stdout/stderr) for a deployment. */
  async buildLog(id: string): Promise<string[]> {
    const events = await this.get<{ type?: string; text?: string; payload?: { text?: string } }[]>(`/v3/deployments/${encodeURIComponent(id)}/events?builds=1&limit=-1`)
    return (Array.isArray(events) ? events : []).map((e) => e.payload?.text ?? e.text ?? '').filter((t) => t !== undefined)
  }

  /** Redeploys an existing deployment's source (same commit, same target unless overridden). */
  redeploy(dep: { uid: string; name: string; target?: string | null }, target?: 'production' | 'preview') {
    const t = target ?? (dep.target === 'production' ? 'production' : undefined)
    return this.post<{ id: string; url: string; readyState?: string; inspectorUrl?: string }>(`/v13/deployments?forceNew=1`, {
      name: dep.name,
      deploymentId: dep.uid,
      ...(t ? { target: t } : {}),
    })
  }
}

export async function vercel(ctx: { env: Env; db: Db; signal?: AbortSignal }): Promise<Vercel> {
  const s = await getSecret<VercelSecret>(ctx.env, ctx.db, 'vercel')
  return new Vercel(s.token, s.teamId, ctx.signal)
}

export async function connectVercel(token: string, teamId: string | undefined, signal?: AbortSignal) {
  const plain = new Vercel(token, undefined, signal)
  const { user } = await plain.get<{ user: { username: string; email?: string; defaultTeamId?: string | null } }>('/v2/user')
  const team = teamId || user.defaultTeamId || undefined
  let teamSlug: string | undefined
  if (team) {
    const t = await plain.get<{ slug?: string; name?: string }>(`/v2/teams/${encodeURIComponent(team)}`).catch(() => undefined)
    teamSlug = t?.slug
  }
  return {
    secret: { token, teamId: team } satisfies VercelSecret,
    account: teamSlug ? `${user.username} · ${teamSlug}` : user.username,
    meta: { username: user.username, teamId: team, teamSlug },
  }
}

/** The useful part of a failed build log: from the first error line, plus the tail. */
export function logExcerpt(lines: string[], max = 80): string {
  const clean = lines.map((l) => l.replace(/\u001b\[[0-9;]*m/g, '')).filter((l, i, a) => l.trim() || (a[i - 1] ?? '').trim())
  const first = clean.findIndex((l) => /(error|failed|ERR!|exited with|Cannot find|not found|Type error)/i.test(l))
  const start = first >= 0 ? Math.max(0, first - 3) : Math.max(0, clean.length - max)
  return truncate(clean.slice(start, start + max).join('\n'), 6500)
}

export function stateOf(d: VDeployment): string {
  return d.state ?? d.readyState ?? 'UNKNOWN'
}

export function formatDeployments(list: VDeployment[], now: number): string {
  if (!list.length) return 'No deployments.'
  return list
    .map((d) => {
      const msg = d.meta?.githubCommitMessage?.split('\n')[0]
      const branch = d.meta?.githubCommitRef
      const err = d.errorMessage && FAILED_STATES.has(stateOf(d)) ? ` — ${d.errorMessage}` : ''
      return `- ${d.name}: **${stateOf(d)}** ${d.target === 'production' ? '(production)' : '(preview)'} ${relTime(d.created, now)}${branch ? ` on \`${branch}\`` : ''}${msg ? ` "${clip(msg, 70)}"` : ''} — ${d.uid} https://${d.url}${err}`
    })
    .join('\n')
}

const available = (ctx: RunContext) => isConnected(ctx.db, 'vercel')

async function projectIdFor(v: Vercel, nameOrId: string): Promise<string> {
  if (nameOrId.startsWith('prj_')) return nameOrId
  const p = await v.get<{ id: string }>(`/v9/projects/${encodeURIComponent(nameOrId)}`)
  return p.id
}

export function vercelTools(): Tool[] {
  const tools: Tool[] = [
    {
      name: 'vercel_projects',
      description: "List the owner's Vercel projects with their latest production deployment state.",
      parameters: { type: 'object', properties: {} },
      risk: 'read',
      title: () => 'Listing Vercel projects',
      available,
      async run(_args, ctx) {
        const v = await vercel(ctx)
        const projects = await v.projects(100)
        const now = ctx.now().getTime()
        const lines = projects.map((p) => {
          const prod = p.targets?.production
          const latest = p.latestDeployments?.[0]
          const state = prod?.readyState ?? latest?.readyState ?? 'no deployments'
          const when = prod?.createdAt ?? latest?.createdAt
          return `- ${p.name}${p.framework ? ` (${p.framework})` : ''}: production ${state}${when ? ` ${relTime(when, now)}` : ''}${p.link?.repo ? ` — repo ${p.link.org}/${p.link.repo}` : ''}${prod?.url ? ` https://${prod.url}` : ''}`
        })
        return { content: lines.join('\n') || 'No projects.', display: `${projects.length} projects` }
      },
    },
    {
      name: 'vercel_deployments',
      description: 'Recent Vercel deployments with their state (READY, BUILDING, ERROR, BLOCKED, CANCELED), optionally for one project or only failures.',
      parameters: {
        type: 'object',
        properties: {
          project: { type: 'string', description: 'project name or id' },
          failedOnly: { type: 'boolean' },
          limit: { type: 'number', description: 'default 15' },
        },
      },
      risk: 'read',
      title: (a) => (a.project ? `Checking ${a.project} deployments` : 'Checking Vercel deployments'),
      available,
      async run(args, ctx) {
        const v = await vercel(ctx)
        const projectId = args.project ? await projectIdFor(v, argStr(args, 'project')) : undefined
        let list = await v.deployments({ projectId, limit: argNum(args, 'limit', 15, 1, 100) })
        if (args.failedOnly) list = list.filter((d) => FAILED_STATES.has(stateOf(d)))
        return { content: formatDeployments(list, ctx.now().getTime()), display: `${list.length} deployments` }
      },
    },
    {
      name: 'vercel_build_logs',
      description: 'Why a Vercel deployment failed: its error message and the relevant part of the build log.',
      parameters: { type: 'object', required: ['deployment'], properties: { deployment: { type: 'string', description: 'deployment id (dpl_…) or URL' } } },
      risk: 'read',
      title: (a) => `Reading build log ${a.deployment}`,
      available,
      async run(args, ctx) {
        const v = await vercel(ctx)
        const id = argStr(args, 'deployment').replace(/^https?:\/\//, '')
        const d = await v.deployment(id)
        const head = `**${d.name}** ${stateOf(d)}${d.errorCode ? ` (${d.errorCode}${d.errorStep ? ` in ${d.errorStep}` : ''})` : ''}${d.errorMessage ? `: ${d.errorMessage}` : ''}`
        const lines = await v.buildLog(d.id ?? d.uid)
        return { content: `${head}\n\n\`\`\`\n${lines.length ? logExcerpt(lines) : '(no build output — it never started building)'}\n\`\`\`` }
      },
    },
    {
      name: 'vercel_redeploy',
      description: 'Redeploy an existing Vercel deployment (same commit). Needs the owner\'s approval.',
      parameters: {
        type: 'object',
        required: ['deployment'],
        properties: {
          deployment: { type: 'string', description: 'deployment id (dpl_…) to redeploy' },
          target: { type: 'string', enum: ['production', 'preview'], description: 'defaults to the original target' },
        },
      },
      risk: 'act',
      title: (a) => `Redeploying ${a.deployment}`,
      available,
      async run(args, ctx) {
        const v = await vercel(ctx)
        const d = await v.deployment(argStr(args, 'deployment'))
        const target = argStr(args, 'target', false) as 'production' | 'preview' | ''
        const where = target || (d.target === 'production' ? 'production' : 'preview')
        const g = await gate(ctx, {
          tool: 'vercel_redeploy',
          risk: 'act',
          title: `Redeploy ${d.name} to ${where}`,
          preview: `Rebuild **${d.name}** from deployment \`${d.id}\`${d.meta?.githubCommitMessage ? ` ("${d.meta.githubCommitMessage.split('\n')[0]}")` : ''} and ship it to **${where}**.`,
        })
        if (!g.approved) return g.result
        const r = await v.redeploy({ uid: d.id, name: d.name, target: d.target }, target || undefined)
        return { content: `Redeploy started: ${r.id} https://${r.url} (${r.readyState ?? 'QUEUED'})${r.inspectorUrl ? ` — ${r.inspectorUrl}` : ''}`, display: 'Redeploy started' }
      },
    },
  ]
  return tools.map(safeTool)
}
