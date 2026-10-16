/** GitHub (personal access token): repos, PRs, issues, failed Actions runs, files; issue/comment with approval. */
import type { Db, Env, RunContext, Tool } from '../contracts'
import { apiFetch, apiJson, argList, argNum, argStr, gate, relTime, safeTool, truncate } from './lib'
import { getSecret, isConnected } from './store'

const API = 'https://api.github.com'
const P = 'GitHub'

export interface GithubSecret {
  token: string
  login?: string
}

export interface GhRepo {
  full_name: string
  name: string
  private: boolean
  html_url: string
  description: string | null
  pushed_at: string
  default_branch: string
  open_issues_count: number
  archived: boolean
  fork: boolean
  language: string | null
}

export interface GhRun {
  id: number
  name: string
  head_branch: string
  head_sha: string
  event: string
  status: string
  conclusion: string | null
  html_url: string
  created_at: string
  updated_at: string
  workflow_id: number
  display_title?: string
}

export interface GhSearchItem {
  number: number
  title: string
  html_url: string
  state: string
  updated_at: string
  created_at: string
  draft?: boolean
  user: { login: string } | null
  repository_url: string
  pull_request?: unknown
  labels?: { name: string }[]
  comments?: number
}

export class Github {
  constructor(
    private readonly token: string,
    readonly login: string | undefined,
    private readonly signal?: AbortSignal,
  ) {}

  private headers() {
    return { authorization: `Bearer ${this.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }
  }

  get<T>(path: string): Promise<T> {
    return apiJson<T>(P, `${API}${path}`, { headers: this.headers() }, this.signal)
  }

  send<T>(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<T> {
    return apiJson<T>(P, `${API}${path}`, { method, headers: this.headers(), body }, this.signal)
  }

  async text(path: string, accept = 'application/vnd.github.raw'): Promise<string> {
    const res = await apiFetch(P, `${API}${path}`, { headers: { ...this.headers(), accept } }, this.signal)
    return res.text()
  }

  viewer(): Promise<{ login: string; name: string | null; public_repos: number; total_private_repos?: number }> {
    return this.get('/user')
  }

  /** Repos the owner can push to, most recently pushed first. */
  async recentRepos(limit = 30, sinceDays?: number): Promise<GhRepo[]> {
    const repos = await this.get<GhRepo[]>(`/user/repos?sort=pushed&direction=desc&per_page=${Math.min(100, limit)}&affiliation=owner,collaborator,organization_member`)
    const cutoff = sinceDays ? Date.now() - sinceDays * 86_400_000 : 0
    return repos.filter((r) => !r.archived && Date.parse(r.pushed_at) >= cutoff).slice(0, limit)
  }

  /** Latest run per workflow+branch that is currently failing (a later green run clears it). */
  async failingRuns(repo: string, perRepo = 30): Promise<GhRun[]> {
    const { workflow_runs } = await this.get<{ workflow_runs: GhRun[] }>(`/repos/${repo}/actions/runs?per_page=${perRepo}&exclude_pull_requests=true`)
    const latest = new Map<string, GhRun>()
    for (const run of workflow_runs) {
      // skipped/cancelled runs say nothing about whether the workflow is healthy
      if (run.status !== 'completed' || run.conclusion === 'skipped' || run.conclusion === 'cancelled' || run.conclusion === 'neutral') continue
      const key = `${run.workflow_id}:${run.head_branch}`
      if (!latest.has(key)) latest.set(key, run)
    }
    return [...latest.values()].filter((r) => r.conclusion === 'failure' || r.conclusion === 'timed_out' || r.conclusion === 'startup_failure')
  }

  search(q: string, perPage = 20): Promise<{ total_count: number; items: GhSearchItem[] }> {
    return this.get(`/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=${perPage}`)
  }

  async runDetails(repo: string, runId: number): Promise<string> {
    const run = await this.get<GhRun>(`/repos/${repo}/actions/runs/${runId}`)
    const { jobs } = await this.get<{ jobs: { id: number; name: string; conclusion: string | null; html_url: string; steps?: { name: string; conclusion: string | null; number: number }[] }[] }>(
      `/repos/${repo}/actions/runs/${runId}/jobs?per_page=50`,
    )
    const failed = jobs.filter((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out')
    const lines = [`**${run.name}** on \`${run.head_branch}\` — ${run.conclusion ?? run.status} (${run.html_url})`]
    for (const job of failed.slice(0, 3)) {
      const steps = (job.steps ?? []).filter((s) => s.conclusion === 'failure').map((s) => s.name)
      lines.push(`\n### Job: ${job.name}${steps.length ? ` — failed step: ${steps.join(', ')}` : ''}`)
      try {
        const log = await this.text(`/repos/${repo}/actions/jobs/${job.id}/logs`, 'application/vnd.github+json')
        lines.push('```', errorTail(log, 60), '```')
      } catch (err) {
        lines.push(`(log unavailable: ${err instanceof Error ? err.message : err})`)
      }
    }
    if (!failed.length) lines.push('No failed jobs in this run.')
    return lines.join('\n')
  }
}

/** The useful end of a CI log: lines around the first error plus the last lines, timestamps stripped. */
export function errorTail(log: string, max: number): string {
  const lines = log.split('\n').map((l) => l.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/, '').replace(/\u001b\[[0-9;]*m/g, ''))
  const firstErr = lines.findIndex((l) => /(##\[error\]|\berror\b|ERR!|FAIL|Traceback|Exception)/i.test(l))
  const picked = new Set<number>()
  if (firstErr >= 0) for (let i = Math.max(0, firstErr - 5); i < Math.min(lines.length, firstErr + 15); i++) picked.add(i)
  for (let i = Math.max(0, lines.length - (max - picked.size)); i < lines.length; i++) picked.add(i)
  const out: string[] = []
  let prev = -2
  for (const i of [...picked].sort((a, b) => a - b)) {
    if (i !== prev + 1 && out.length) out.push('…')
    out.push(lines[i] ?? '')
    prev = i
  }
  return truncate(out.join('\n').trim(), 6000)
}

export async function github(ctx: { env: Env; db: Db; signal?: AbortSignal }): Promise<Github> {
  const s = await getSecret<GithubSecret>(ctx.env, ctx.db, 'github')
  return new Github(s.token, s.login, ctx.signal)
}

const repoName = (url: string) => url.replace('https://api.github.com/repos/', '')

export function formatItems(items: GhSearchItem[], now = Date.now()): string {
  if (!items.length) return 'None.'
  return items
    .map((i) => `- ${repoName(i.repository_url)}#${i.number} ${i.draft ? '[draft] ' : ''}${i.title} — by ${i.user?.login ?? '?'}, updated ${relTime(Date.parse(i.updated_at), now)} (${i.html_url})`)
    .join('\n')
}

/** Validates a token: returns the account label shown in the app. */
export async function connectGithub(token: string, signal?: AbortSignal) {
  const gh = new Github(token, undefined, signal)
  const me = await gh.viewer()
  return { secret: { token, login: me.login } satisfies GithubSecret, account: me.name ? `${me.name} (@${me.login})` : `@${me.login}`, meta: { login: me.login } }
}

function normRepo(gh: Github, repo: string): string {
  const r = repo.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '')
  return r.includes('/') ? r : `${gh.login ?? ''}/${r}`
}

const available = (ctx: RunContext) => isConnected(ctx.db, 'github')

export function githubTools(): Tool[] {
  const tools: Tool[] = [
    {
      name: 'github_repos',
      description: "List the owner's GitHub repositories with recent activity (most recently pushed first).",
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'max repos (default 20)' },
          sinceDays: { type: 'number', description: 'only repos pushed in the last N days' },
        },
      },
      risk: 'read',
      title: () => 'Listing your GitHub repos',
      available,
      async run(args, ctx) {
        const gh = await github(ctx)
        const repos = await gh.recentRepos(argNum(args, 'limit', 20, 1, 100), args.sinceDays ? argNum(args, 'sinceDays', 30, 1, 3650) : undefined)
        const now = ctx.now().getTime()
        const content = repos
          .map((r) => `- ${r.full_name}${r.private ? ' (private)' : ''} — pushed ${relTime(Date.parse(r.pushed_at), now)}, ${r.open_issues_count} open issues/PRs${r.language ? `, ${r.language}` : ''}${r.description ? ` — ${r.description}` : ''}`)
          .join('\n')
        return { content: content || 'No repositories.', display: `${repos.length} repos` }
      },
    },
    {
      name: 'github_prs',
      description: 'Open pull requests: ones waiting for the owner\'s review, ones the owner opened, or all open PRs in a repo.',
      parameters: {
        type: 'object',
        properties: {
          filter: { type: 'string', enum: ['review_requested', 'mine', 'involves', 'repo'], description: 'default involves' },
          repo: { type: 'string', description: 'owner/name (for filter=repo)' },
        },
      },
      risk: 'read',
      title: () => 'Checking pull requests',
      available,
      async run(args, ctx) {
        const gh = await github(ctx)
        const login = gh.login ?? (await gh.viewer()).login
        const filter = argStr(args, 'filter', false) || 'involves'
        const q =
          filter === 'repo'
            ? `is:pr is:open repo:${normRepo(gh, argStr(args, 'repo'))}`
            : filter === 'review_requested'
              ? `is:pr is:open review-requested:${login} archived:false`
              : filter === 'mine'
                ? `is:pr is:open author:${login} archived:false`
                : `is:pr is:open involves:${login} archived:false`
        const r = await gh.search(q, 30)
        return { content: `${r.total_count} open PRs (${filter}).\n${formatItems(r.items, ctx.now().getTime())}`, display: `${r.total_count} PRs` }
      },
    },
    {
      name: 'github_issues',
      description: 'Open issues assigned to the owner, in the owner\'s repos, in one repo, or matching a GitHub search query.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'owner/name to list that repo only' },
          query: { type: 'string', description: 'extra GitHub search qualifiers, e.g. "label:bug"' },
          state: { type: 'string', enum: ['open', 'closed'], description: 'default open' },
        },
      },
      risk: 'read',
      title: (a) => (a.repo ? `Reading issues in ${a.repo}` : 'Checking your issues'),
      available,
      async run(args, ctx) {
        const gh = await github(ctx)
        const login = gh.login ?? (await gh.viewer()).login
        const state = argStr(args, 'state', false) === 'closed' ? 'closed' : 'open'
        const scope = args.repo ? `repo:${normRepo(gh, argStr(args, 'repo'))}` : `user:${login}`
        const q = `is:issue is:${state} ${scope} ${argStr(args, 'query', false)}`.trim()
        const [mine, assigned] = await Promise.all([gh.search(q, 25), args.repo ? Promise.resolve(undefined) : gh.search(`is:issue is:${state} assignee:${login}`, 15)])
        const parts = [`${mine.total_count} ${state} issues (${scope}).`, formatItems(mine.items, ctx.now().getTime())]
        if (assigned) parts.push(`\nAssigned to you anywhere (${assigned.total_count}):`, formatItems(assigned.items, ctx.now().getTime()))
        return { content: parts.join('\n'), display: `${mine.total_count} issues` }
      },
    },
    {
      name: 'github_failed_runs',
      description: 'GitHub Actions workflows that are currently failing (latest run per workflow and branch) across recently active repos, or one repo.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'owner/name; omit to scan repos pushed in the last 14 days' },
          runId: { type: 'number', description: 'with repo: show failed jobs and the error part of the log for this run' },
        },
      },
      risk: 'read',
      title: (a) => (a.runId ? `Reading CI logs for run ${a.runId}` : 'Checking failing CI runs'),
      available,
      async run(args, ctx) {
        const gh = await github(ctx)
        if (args.repo && args.runId) {
          const content = await gh.runDetails(normRepo(gh, argStr(args, 'repo')), argNum(args, 'runId', 0, 0, Number.MAX_SAFE_INTEGER))
          return { content }
        }
        const repos = args.repo ? [normRepo(gh, argStr(args, 'repo'))] : (await gh.recentRepos(12, 14)).map((r) => r.full_name)
        const failing = await collectFailing(gh, repos)
        return { content: formatFailing(failing, ctx.now().getTime()), display: `${failing.length} failing` }
      },
    },
    {
      name: 'github_read_file',
      description: 'Read a file (or list a directory) from a GitHub repo.',
      parameters: {
        type: 'object',
        required: ['repo', 'path'],
        properties: {
          repo: { type: 'string', description: 'owner/name' },
          path: { type: 'string', description: 'file or directory path; "" for the root' },
          ref: { type: 'string', description: 'branch, tag or sha (default branch if omitted)' },
        },
      },
      risk: 'read',
      title: (a) => `Reading ${a.repo}/${a.path ?? ''}`,
      available,
      async run(args, ctx) {
        const gh = await github(ctx)
        const repo = normRepo(gh, argStr(args, 'repo'))
        const path = argStr(args, 'path', false).replace(/^\//, '')
        const ref = argStr(args, 'ref', false)
        const q = ref ? `?ref=${encodeURIComponent(ref)}` : ''
        const meta = await gh.get<{ type: string; size: number; name: string; path: string }[] | { type: string; size: number; content?: string; encoding?: string }>(
          `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}${q}`,
        )
        if (Array.isArray(meta)) {
          return { content: meta.map((e) => `${e.type === 'dir' ? '📁' : '📄'} ${e.path}${e.type === 'file' ? ` (${e.size} B)` : ''}`).join('\n') || '(empty)' }
        }
        if (meta.type !== 'file') return { content: `${path} is a ${meta.type}` }
        if (meta.size > 400_000) return { content: `${path} is ${meta.size} bytes — too large to read here.`, isError: true }
        const text = await gh.text(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}${q}`)
        return { content: truncate(text, 7500), display: `${path} (${meta.size} B)` }
      },
    },
    {
      name: 'github_create_issue',
      description: 'Open a new issue in one of the owner\'s repos (needs the owner\'s approval).',
      parameters: {
        type: 'object',
        required: ['repo', 'title', 'body'],
        properties: {
          repo: { type: 'string' },
          title: { type: 'string' },
          body: { type: 'string', description: 'markdown' },
          labels: { type: 'array', items: { type: 'string' } },
        },
      },
      risk: 'act',
      title: (a) => `Opening an issue in ${a.repo}`,
      available,
      async run(args, ctx) {
        const gh = await github(ctx)
        const repo = normRepo(gh, argStr(args, 'repo'))
        const labels = argList(args, 'labels')
        const g = await gate(ctx, {
          tool: 'github_create_issue',
          risk: 'act',
          title: `Open issue in ${repo}`,
          preview: `**Repo:** ${repo}\n**Title:** ${argStr(args, 'title')}${labels.length ? `\n**Labels:** ${labels.join(', ')}` : ''}\n\n${argStr(args, 'body')}`,
          editable: { title: argStr(args, 'title'), body: argStr(args, 'body') },
        })
        if (!g.approved) return g.result
        const issue = await gh.send<{ number: number; html_url: string }>('POST', `/repos/${repo}/issues`, {
          title: g.edits.title,
          body: g.edits.body,
          ...(labels.length ? { labels } : {}),
        })
        return { content: `Opened ${repo}#${issue.number}: ${issue.html_url}`, display: `Opened #${issue.number}` }
      },
    },
    {
      name: 'github_comment',
      description: 'Comment on an issue or pull request (shows the owner the draft first).',
      parameters: {
        type: 'object',
        required: ['repo', 'number', 'body'],
        properties: { repo: { type: 'string' }, number: { type: 'number' }, body: { type: 'string' } },
      },
      risk: 'draft',
      title: (a) => `Commenting on ${a.repo}#${a.number}`,
      available,
      async run(args, ctx) {
        const gh = await github(ctx)
        const repo = normRepo(gh, argStr(args, 'repo'))
        const num = argNum(args, 'number', 0, 1, Number.MAX_SAFE_INTEGER)
        const g = await gate(ctx, {
          tool: 'github_comment',
          risk: 'draft',
          title: `Comment on ${repo}#${num}`,
          preview: argStr(args, 'body'),
          editable: { body: argStr(args, 'body') },
        })
        if (!g.approved) return g.result
        const c = await gh.send<{ html_url: string }>('POST', `/repos/${repo}/issues/${num}/comments`, { body: g.edits.body })
        return { content: `Commented: ${c.html_url}`, display: 'Comment posted' }
      },
    },
  ]
  return tools.map(safeTool)
}

export interface FailingRun extends GhRun {
  repo: string
}

export async function collectFailing(gh: Github, repos: string[]): Promise<FailingRun[]> {
  const settled = await Promise.allSettled(repos.map(async (repo) => (await gh.failingRuns(repo)).map((r) => ({ ...r, repo }))))
  return settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : [])).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
}

export function formatFailing(runs: FailingRun[], now: number): string {
  if (!runs.length) return 'No failing workflows. ✅'
  return runs
    .map((r) => `- ${r.repo}: **${r.name}** failing on \`${r.head_branch}\` (${r.event}, ${relTime(Date.parse(r.updated_at), now)}) — "${r.display_title ?? ''}" run ${r.id} ${r.html_url}`)
    .join('\n')
}
