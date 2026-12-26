import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => (await import('../agents/helpers/core')).fakeCore)

import type { Connector } from '../../../shared/protocol'
import type { Tool } from '../../src/contracts'
import { connectors } from '../../src/connectors'
import { cockpitData, cockpitMarkdown } from '../../src/connectors/cockpit'
import { decryptJson, encryptJson, randomToken, safeEqual } from '../../src/connectors/crypto'
import { Github, errorTail } from '../../src/connectors/github'
import { getRow, saveConnection } from '../../src/connectors/store'
import { FAILED_STATES, formatDeployments, logExcerpt, stateOf, type VDeployment } from '../../src/connectors/vercel'
import { TEST_SECRETS_KEY, call, fakeRoute, fakeRun, migratedDb, viaLoop } from '../agents/helpers/fakes'
import { fixture, mockFetch, status } from './helpers'

const routes = connectors.routes
const tool = (ctxDb: Parameters<NonNullable<typeof connectors.tools>>[0], name: string) => connectors.tools?.(ctxDb).find((t) => t.name === name) as Tool

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('encryption at rest', () => {
  it('round-trips and uses a fresh IV each time', async () => {
    const a = await encryptJson(TEST_SECRETS_KEY, { token: 'ghp_secret' }, 'github')
    const b = await encryptJson(TEST_SECRETS_KEY, { token: 'ghp_secret' }, 'github')
    expect(a).not.toBe(b)
    expect(a).not.toContain('ghp_secret')
    expect(await decryptJson(TEST_SECRETS_KEY, a, 'github')).toEqual({ token: 'ghp_secret' })
  })

  it('is bound to its connector id and its key', async () => {
    const blob = await encryptJson(TEST_SECRETS_KEY, { token: 't' }, 'github')
    await expect(decryptJson(TEST_SECRETS_KEY, blob, 'vercel')).rejects.toThrow(/could not decrypt/)
    await expect(decryptJson('b'.repeat(64), blob, 'github')).rejects.toThrow(/could not decrypt/)
  })

  it('refuses to store anything without a proper SECRETS_KEY', async () => {
    await expect(encryptJson(undefined, {}, 'x')).rejects.toThrow(/SECRETS_KEY is not set/)
    await expect(encryptJson('short', {}, 'x')).rejects.toThrow(/64 hex/)
  })

  it('helpers', () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'ab')).toBe(false)
  })
})

describe('connector routes', () => {
  it('lists every connector with its tools and status', async () => {
    const rc = fakeRoute()
    const { connectors: list } = (await (await call(routes, rc, 'GET', '/v1/connectors')).json()) as { connectors: Connector[] }
    expect(list.map((c) => c.id)).toEqual(['github', 'vercel', 'google', 'notion', 'telegram', 'browser', 'custom_mcp'])
    expect(list.every((c) => c.status === 'not_connected')).toBe(true)
    expect(list.find((c) => c.id === 'github')?.tools).toEqual(expect.arrayContaining(['github_repos', 'github_failed_runs', 'github_create_issue', 'github_comment', 'dev_cockpit']))
    expect(list.find((c) => c.id === 'google')?.error).toMatch(/OAuth client/)
    expect(list.find((c) => c.id === 'browser')?.status).toBe('not_connected')
  })

  it('shows Exa availability without exposing the key or offering a browser fallback', async () => {
    const rc = fakeRoute({ env: { EXA_API_KEY: 'test-only-exa' } })
    const { connectors: list } = (await (await call(routes, rc, 'GET', '/v1/connectors')).json()) as { connectors: Connector[] }
    expect(list.find((c) => c.id === 'browser')).toMatchObject({ status: 'connected', account: 'Exa', tools: [] })
    expect(JSON.stringify(list)).not.toContain('test-only-exa')
  })

  it('PUT validates the GitHub token, stores it encrypted, and shows the account', async () => {
    const f = mockFetch([['GET', /api\.github\.com\/user$/, fixture('github-user.json')]])
    const rc = fakeRoute()
    const res = await call(routes, rc, 'PUT', '/v1/connectors/github', { token: 'ghp_live_token_123' })
    expect(res.status).toBe(200)
    const c = (await res.json()) as Connector
    expect(c).toMatchObject({ id: 'github', status: 'connected', account: 'Octo Owner (@octo-owner)' })
    expect(f.calls[0]?.headers.get('authorization')).toBe('Bearer ghp_live_token_123')
    const row = getRow(rc.db, 'github')
    expect(row?.secret).toBeTruthy()
    expect(row?.secret).not.toContain('ghp_live_token_123')
    // tools become available
    const run = fakeRun({ db: rc.db })
    expect(tool(run, 'github_repos').available?.(run)).toBe(true)
  })

  it('PUT with a bad token fails with the provider’s reason and stores nothing', async () => {
    mockFetch([['GET', /api\.github\.com\/user$/, status(401, { message: 'Bad credentials' })]])
    const rc = fakeRoute()
    const res = await call(routes, rc, 'PUT', '/v1/connectors/github', { token: 'nope' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/Could not connect GitHub: GitHub: Bad credentials \[HTTP 401\]/)
    expect(getRow(rc.db, 'github')).toBeUndefined()
  })

  it('Vercel defaults to the user’s default team', async () => {
    const f = mockFetch([
      ['GET', /\/v2\/user$/, { user: { username: 'octo', defaultTeamId: 'team_123' } }],
      ['GET', /\/v2\/teams\/team_123$/, { slug: 'octos-projects' }],
      ['GET', /\/v6\/deployments/, fixture('vercel-deployments.json')],
    ])
    const rc = fakeRoute()
    const c = (await (await call(routes, rc, 'PUT', '/v1/connectors/vercel', { token: 'vc_tok' })).json()) as Connector
    expect(c.account).toBe('octo · octos-projects')
    const run = fakeRun({ db: rc.db })
    const out = await tool(run, 'vercel_deployments').run({ failedOnly: true }, run)
    expect(f.calls.at(-1)?.url).toMatch(/teamId=team_123/)
    expect(out.content).toMatch(/project-a: \*\*BLOCKED\*\* \(production\)/)
    expect(out.content).toMatch(/couldn’t find a Git account for the commit author/)
  })

  it('rejects PUT for OAuth connectors and unknown ids; DELETE removes', async () => {
    const rc = fakeRoute()
    expect((await call(routes, rc, 'PUT', '/v1/connectors/google', { token: 'x' })).status).toBe(400)
    expect((await call(routes, rc, 'PUT', '/v1/connectors/myspace', { token: 'x' })).status).toBe(404)
    expect((await call(routes, rc, 'PUT', '/v1/connectors/github', {})).status).toBe(400)
    await saveConnection(rc.env, rc.db, 'notion', { secret: { token: 't' }, account: 'x' }, 1)
    expect((await call(routes, rc, 'DELETE', '/v1/connectors/notion')).status).toBe(200)
    expect(getRow(rc.db, 'notion')).toBeUndefined()
  })
})

async function connected(id: 'github' | 'vercel' | 'notion', secret: unknown) {
  const db = migratedDb()
  const run = fakeRun({ db })
  await saveConnection(run.env, db, id, { secret, account: 'x' }, 1)
  return run
}

describe('GitHub mapping', () => {
  it('github_repos lists recent repos from the API shape', async () => {
    mockFetch([['GET', /\/user\/repos/, fixture('github-repos.json')]])
    const run = await connected('github', { token: 't', login: 'octo-owner' })
    const r = await tool(run, 'github_repos').run({ limit: 3 }, run)
    expect(r.content.split('\n')).toHaveLength(3)
    expect(r.content).toMatch(/^- octo-owner\/repo-a \(private\) — pushed /)
  })

  it('failing = latest meaningful run per workflow+branch failed (skipped runs ignored)', async () => {
    const runs = fixture<{ workflow_runs: Record<string, unknown>[] }>('github-runs.json')
    // real fixture: skipped, then success → healthy. Add a second workflow whose latest run failed.
    runs.workflow_runs.unshift(
      { ...runs.workflow_runs[0], id: 9001, name: 'deploy', workflow_id: 42, head_branch: 'main', conclusion: 'failure', updated_at: '2026-10-16T09:00:00Z' },
      { ...runs.workflow_runs[0], id: 9000, name: 'deploy', workflow_id: 42, head_branch: 'main', conclusion: 'success', updated_at: '2026-10-15T09:00:00Z' },
    )
    mockFetch([['GET', /\/actions\/runs/, runs]])
    const gh = new Github('t', 'octo-owner')
    const failing = await gh.failingRuns('octo-owner/repo-a')
    expect(failing.map((r) => [r.name, r.head_branch, r.id])).toEqual([['deploy', 'main', 9001]])
  })

  it('github_prs builds the right search query', async () => {
    const f = mockFetch([['GET', /\/search\/issues/, fixture('github-search-prs.json')]])
    const run = await connected('github', { token: 't', login: 'octo-owner' })
    const r = await tool(run, 'github_prs').run({ filter: 'review_requested' }, run)
    expect(decodeURIComponent(f.calls[0]?.url ?? '')).toContain('q=is:pr is:open review-requested:octo-owner archived:false')
    expect(r.content).toMatch(/octo-owner\/repo-\w#\d+ Example PR title/)
  })

  it('github_create_issue: rejected → nothing is sent', async () => {
    const f = mockFetch([['POST', /\/issues$/, { number: 7, html_url: 'https://github.com/o/r/issues/7' }]])
    const db = migratedDb()
    const run = fakeRun({ db, approve: () => false })
    await saveConnection(run.env, db, 'github', { secret: { token: 't', login: 'octo-owner' } }, 1)
    const out = await viaLoop(run, tool(run, 'github_create_issue'), { repo: 'repo-a', title: 'Bug', body: 'Steps' })
    expect(out).toMatch(/did not approve/)
    expect(run.approvals[0]).toMatchObject({ tool: 'github_create_issue', risk: 'act', editable: { title: 'Bug', body: 'Steps' } })
    expect(f.calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })

  it('github_create_issue: approved with edits → sends the edited version to the right repo', async () => {
    const f = mockFetch([['POST', /\/repos\/octo-owner\/repo-a\/issues$/, { number: 7, html_url: 'https://github.com/octo-owner/repo-a/issues/7' }]])
    const db = migratedDb()
    const run = fakeRun({ db, approve: () => ({ edits: { title: 'Login fails on iOS 26' } }) })
    await saveConnection(run.env, db, 'github', { secret: { token: 't', login: 'octo-owner' } }, 1)
    const out = await viaLoop(run, tool(run, 'github_create_issue'), { repo: 'repo-a', title: 'Bug', body: 'Steps' })
    expect(out).toMatch(/Opened octo-owner\/repo-a#7/)
    expect(f.bodies(/\/issues$/)[0]).toEqual({ title: 'Login fails on iOS 26', body: 'Steps' })
  })

  it('errorTail keeps the error and the end of a CI log', () => {
    const log = ['2026-10-16T09:00:00.000Z setup', ...Array.from({ length: 200 }, (_, i) => `line ${i}`), '2026-10-16T09:01:00.000Z ##[error]Process completed with exit code 1.', 'tail a', 'tail b'].join('\n')
    const out = errorTail(log, 20)
    expect(out).toContain('##[error]Process completed with exit code 1.')
    expect(out).toContain('tail b')
    expect(out).not.toContain('2026-10-16T')
  })
})

describe('Vercel mapping', () => {
  it('state + formatting from the recorded deployments', () => {
    const { deployments } = fixture<{ deployments: VDeployment[] }>('vercel-deployments.json')
    expect(deployments.every((d) => FAILED_STATES.has(stateOf(d)))).toBe(true)
    const text = formatDeployments(deployments.slice(0, 2), deployments[0]?.created ?? 0)
    expect(text).toMatch(/^- project-a: \*\*BLOCKED\*\* \(production\) 0m ago on `main` "Commit message"/)
  })

  it('build log excerpt starts at the first error', () => {
    const events = fixture<{ payload: { text: string } }[]>('vercel-build-events.json')
    const out = logExcerpt(events.map((e) => e.payload.text))
    expect(out.split("\n")[0]).toBe("Running \"npm run build\"")
    expect(out).not.toContain("Cloning")
    expect(out).toContain('The PNG is not in RGBA format!')
    expect(out).toContain('exited with 1')
  })

  it('vercel_build_logs + vercel_redeploy (gated, sends deploymentId + target)', async () => {
    const f = mockFetch([
      ['GET', /\/v13\/deployments\/dpl_x/, { id: 'dpl_x', uid: 'dpl_x', name: 'project-a', url: 'a.vercel.app', created: 1, readyState: 'ERROR', target: 'production', errorCode: 'BUILD_UTILS_SPAWN_1', errorMessage: 'Command "npm run build" exited with 1' }],
      ['GET', /\/v3\/deployments\/dpl_x\/events/, fixture('vercel-build-events.json')],
      ['POST', /\/v13\/deployments\?forceNew=1/, { id: 'dpl_new', url: 'new.vercel.app', readyState: 'QUEUED' }],
    ])
    const run = await connected('vercel', { token: 't', teamId: 'team_1' })
    const logs = await tool(run, 'vercel_build_logs').run({ deployment: 'dpl_x' }, run)
    expect(logs.content).toMatch(/\*\*project-a\*\* ERROR \(BUILD_UTILS_SPAWN_1\): Command "npm run build" exited with 1/)
    const out = await viaLoop(run, tool(run, 'vercel_redeploy'), { deployment: 'dpl_x' })
    expect(run.approvals[0]).toMatchObject({ tool: 'vercel_redeploy', risk: 'act', title: 'Redeploying dpl_x' })
    expect(run.approvals[0]?.preview).toContain('`dpl_x`')
    expect(out).toMatch(/Redeploy started: dpl_new/)
    expect(f.bodies(/forceNew/)[0]).toEqual({ name: 'project-a', deploymentId: 'dpl_x', target: 'production' })
    expect(f.calls.find((c) => c.method === 'POST')?.url).toMatch(/teamId=team_1/)
  })

  it('dev cockpit: broken projects, failing CI and PRs waiting on review in one summary', async () => {
    const runs = fixture<{ workflow_runs: Record<string, unknown>[] }>('github-runs.json')
    runs.workflow_runs.unshift({ ...runs.workflow_runs[0], id: 77, name: 'CI', workflow_id: 5, head_branch: 'main', conclusion: 'failure' })
    mockFetch([
      ['GET', /\/user\/repos/, fixture('github-repos.json')],
      ['GET', /\/actions\/runs/, runs],
      ['GET', /\/search\/issues/, (u: URL) => (u.searchParams.get('q')?.includes('review-requested') ? fixture('github-search-prs.json') : { total_count: 0, items: [] })],
      ['GET', /\/v6\/deployments/, fixture('vercel-deployments.json')],
    ])
    const db = migratedDb()
    const run = fakeRun({ db })
    await saveConnection(run.env, db, 'github', { secret: { token: 't', login: 'octo-owner' } }, 1)
    await saveConnection(run.env, db, 'vercel', { secret: { token: 't' } }, 1)
    // pushed_at in the fixture is "recent" relative to when it was recorded
    vi.useFakeTimers({ now: new Date('2026-10-16T16:00:00Z'), toFake: ['Date'] })
    const d = await cockpitData(run)
    vi.useRealTimers()
    expect(d.vercel?.brokenProjects.map((x) => x.name)).toEqual(['project-a'])
    expect(d.github?.failing.length).toBeGreaterThan(0)
    expect(d.github?.reviewRequested.length).toBeGreaterThan(0)
    const md = cockpitMarkdown(d, Date.parse('2026-10-16T16:00:00Z'))
    expect(md).toMatch(/\*\*Broken \(latest deployment failed\) — 1:\*\*/)
    expect(md).toMatch(/\*\*CI\*\* failing on `main`/)
    expect(md).toMatch(/Waiting on your review \(\d+\)/)
  })
})
