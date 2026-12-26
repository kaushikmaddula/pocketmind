/**
 * Dev cockpit: one summary across every GitHub repo and Vercel project — "what's broken, what's waiting on me".
 * Also feeds the morning briefing and the weekly review.
 */
import type { Db, Env, RunContext, Tool } from '../contracts'
import { collectFailing, formatFailing, formatItems, github, type FailingRun, type GhSearchItem } from './github'
import { relTime, safeTool } from './lib'
import { isConnected } from './store'
import { FAILED_STATES, stateOf, vercel, type VDeployment } from './vercel'

export interface CockpitData {
  github?: {
    login: string
    activeRepos: number
    failing: FailingRun[]
    reviewRequested: GhSearchItem[]
    myOpenPrs: GhSearchItem[]
    assignedIssues: GhSearchItem[]
    error?: string
  }
  vercel?: {
    /** latest deployment per project when it failed */
    brokenProjects: VDeployment[]
    building: VDeployment[]
    recentFailures: VDeployment[]
    projects: number
    error?: string
  }
}

export async function cockpitData(ctx: { env: Env; db: Db; signal?: AbortSignal }): Promise<CockpitData> {
  const out: CockpitData = {}
  const jobs: Promise<void>[] = []
  if (isConnected(ctx.db, 'github')) {
    jobs.push(
      (async () => {
        try {
          const gh = await github(ctx)
          const login = gh.login ?? (await gh.viewer()).login
          const repos = await gh.recentRepos(15, 21)
          const [failing, review, mine, assigned] = await Promise.all([
            collectFailing(gh, repos.map((r) => r.full_name)),
            gh.search(`is:pr is:open review-requested:${login} archived:false`, 15),
            gh.search(`is:pr is:open author:${login} archived:false`, 15),
            gh.search(`is:issue is:open assignee:${login} archived:false`, 15),
          ])
          out.github = { login, activeRepos: repos.length, failing, reviewRequested: review.items, myOpenPrs: mine.items, assignedIssues: assigned.items }
        } catch (err) {
          out.github = { login: '', activeRepos: 0, failing: [], reviewRequested: [], myOpenPrs: [], assignedIssues: [], error: err instanceof Error ? err.message : String(err) }
        }
      })(),
    )
  }
  if (isConnected(ctx.db, 'vercel')) {
    jobs.push(
      (async () => {
        try {
          const v = await vercel(ctx)
          const deps = await v.deployments({ limit: 100 })
          const latestByProject = new Map<string, VDeployment>()
          const latestProdByProject = new Map<string, VDeployment>()
          for (const d of deps) {
            const key = d.projectId ?? d.name
            if (!latestByProject.has(key)) latestByProject.set(key, d)
            if (d.target === 'production' && !latestProdByProject.has(key)) latestProdByProject.set(key, d)
          }
          const broken = [...latestByProject.values()].filter((d) => FAILED_STATES.has(stateOf(d)) && stateOf(d) !== 'CANCELED')
          const dayAgo = Date.now() - 86_400_000
          out.vercel = {
            brokenProjects: broken,
            building: deps.filter((d) => ['BUILDING', 'QUEUED', 'INITIALIZING'].includes(stateOf(d))),
            recentFailures: deps.filter((d) => FAILED_STATES.has(stateOf(d)) && d.created >= dayAgo),
            projects: latestByProject.size,
          }
        } catch (err) {
          out.vercel = { brokenProjects: [], building: [], recentFailures: [], projects: 0, error: err instanceof Error ? err.message : String(err) }
        }
      })(),
    )
  }
  await Promise.all(jobs)
  return out
}

export function cockpitMarkdown(d: CockpitData, now: number): string {
  const parts: string[] = []
  if (!d.github && !d.vercel) return 'Neither GitHub nor Vercel is connected. Connect them in Settings → Connectors.'
  if (d.vercel) {
    parts.push('## Vercel')
    if (d.vercel.error) parts.push(`Could not reach Vercel: ${d.vercel.error}`)
    else {
      parts.push(
        d.vercel.brokenProjects.length
          ? `**Broken (latest deployment failed) — ${d.vercel.brokenProjects.length}:**\n${d.vercel.brokenProjects
              .map((x) => `- ${x.name}: ${stateOf(x)} ${relTime(x.created, now)}${x.errorMessage ? ` — ${x.errorMessage}` : ''} (${x.uid})`)
              .join('\n')}`
          : `All ${d.vercel.projects} recently deployed projects are fine. ✅`,
      )
      if (d.vercel.building.length) parts.push(`Building now: ${d.vercel.building.map((x) => x.name).join(', ')}`)
    }
  }
  if (d.github) {
    parts.push('## GitHub')
    if (d.github.error) parts.push(`Could not reach GitHub: ${d.github.error}`)
    else {
      parts.push(`**Failing CI (${d.github.failing.length}):**\n${formatFailing(d.github.failing, now)}`)
      parts.push(`**Waiting on your review (${d.github.reviewRequested.length}):**\n${formatItems(d.github.reviewRequested, now)}`)
      parts.push(`**Your open PRs (${d.github.myOpenPrs.length}):**\n${formatItems(d.github.myOpenPrs, now)}`)
      parts.push(`**Issues assigned to you (${d.github.assignedIssues.length}):**\n${formatItems(d.github.assignedIssues, now)}`)
      parts.push(`(${d.github.activeRepos} repos active in the last 3 weeks scanned)`)
    }
  }
  return parts.join('\n\n')
}

export function cockpitTools(): Tool[] {
  return [
    safeTool({
      name: 'dev_cockpit',
      description:
        "One summary of all the owner's projects: failing GitHub Actions, broken Vercel deployments, PRs waiting for review, own open PRs, assigned issues. Use first for any 'what's broken / what's waiting on me' question.",
      parameters: { type: 'object', properties: {} },
      risk: 'read',
      title: () => 'Checking all your projects',
      available: (ctx: RunContext) => isConnected(ctx.db, 'github') || isConnected(ctx.db, 'vercel'),
      async run(_args, ctx) {
        const d = await cockpitData(ctx)
        const failing = (d.github?.failing.length ?? 0) + (d.vercel?.brokenProjects.length ?? 0)
        return { content: cockpitMarkdown(d, ctx.now().getTime()), display: failing ? `${failing} broken` : 'All green' }
      },
    }),
  ]
}
