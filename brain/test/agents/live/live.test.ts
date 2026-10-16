/**
 * Live connector proofs (real GitHub, Vercel, MCP). Skipped unless LIVE=1. Model-backed flows (research, council,
 * tasks, schedules, approvals) are proven end to end against the real core with test/agents/e2e/local-e2e.py. Credentials are read here from the
 * owner's local tools (gh CLI, Vercel CLI auth file, macOS Keychain) and never printed or written anywhere.
 *   LIVE=1 npx vitest run test/agents/live --testTimeout=600000
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/core/api', async () => (await import('../helpers/core')).fakeCore)

import type { Tool } from '../../../src/contracts'
import { connectors } from '../../../src/connectors'
import { cockpitData, cockpitMarkdown } from '../../../src/connectors/cockpit'
import { describeCron, nextRuns, parseCron } from '../../../src/agents/cron'
import { formatLocal, isoInZone } from '../../../src/agents/lib/time'
import { call, fakeRoute, fakeRun } from '../helpers/fakes'
import { childProcess, env, fs, os } from '../helpers/node'

const LIVE = env.LIVE === '1'
const log = (title: string, body: unknown) => {
  const text = `\n===== ${title} =====\n${typeof body === 'string' ? body : JSON.stringify(body, null, 2)}\n`
  if (env.LIVE_LOG) fs.appendFileSync(env.LIVE_LOG, text)
  else console.log(text)
}
const tool = (run: Parameters<NonNullable<typeof connectors.tools>>[0], name: string) => connectors.tools?.(run).find((t) => t.name === name) as Tool

function ghToken(): string {
  return childProcess.execFileSync('gh', ['auth', 'token']).toString().trim()
}
function vercelToken(): string {
  return (JSON.parse(fs.readFileSync(`${os.homedir()}/Library/Application Support/com.vercel.cli/auth.json`, 'utf8')) as { token: string }).token
}

describe.skipIf(!LIVE)('LIVE connectors', () => {
  it('GitHub: connect with the owner token, list repos, failing CI runs', async () => {
    const rc = fakeRoute()
    const res = await call(connectors.routes, rc, 'PUT', '/v1/connectors/github', { token: ghToken() })
    const c = (await res.json()) as { status: string; account: string }
    log('GitHub connect', { status: res.status, connector: c })
    expect(c.status).toBe('connected')
    const run = fakeRun({ db: rc.db })
    const repos = await tool(run, 'github_repos').run({ limit: 8 }, run)
    log('github_repos (8 most recently pushed)', repos.content)
    const failing = await tool(run, 'github_failed_runs').run({}, run)
    log('github_failed_runs (repos pushed in the last 14 days)', failing.content)
    const prs = await tool(run, 'github_prs').run({ filter: 'mine' }, run)
    log('github_prs mine', prs.content.split('\n').slice(0, 8).join('\n'))
    expect(repos.isError).toBeFalsy()
    expect(failing.isError).toBeFalsy()
  })

  it('Vercel: connect, list deployments, read a failed build log', async () => {
    const rc = fakeRoute()
    const res = await call(connectors.routes, rc, 'PUT', '/v1/connectors/vercel', { token: vercelToken() })
    const c = (await res.json()) as { status: string; account: string }
    log('Vercel connect', { status: res.status, connector: c })
    expect(c.status).toBe('connected')
    const run = fakeRun({ db: rc.db })
    const deps = await tool(run, 'vercel_deployments').run({ limit: 8 }, run)
    log('vercel_deployments (8 latest)', deps.content)
    const projects = await tool(run, 'vercel_projects').run({}, run)
    log('vercel_projects (first 8)', projects.content.split('\n').slice(0, 8).join('\n'))
    const failed = /\*\*ERROR\*\*.*? — (dpl_\w+) /.exec((await tool(run, 'vercel_deployments').run({ limit: 100, failedOnly: true }, run)).content)
    if (failed) {
      const logs = await tool(run, 'vercel_build_logs').run({ deployment: failed[1] }, run)
      log(`vercel_build_logs ${failed[1]}`, logs.content)
    }
    expect(deps.isError).toBeFalsy()
  })

  it('Dev cockpit across GitHub + Vercel', async () => {
    const rc = fakeRoute()
    await call(connectors.routes, rc, 'PUT', '/v1/connectors/github', { token: ghToken() })
    await call(connectors.routes, rc, 'PUT', '/v1/connectors/vercel', { token: vercelToken() })
    const run = fakeRun({ db: rc.db })
    const d = await cockpitData(run)
    log('dev_cockpit', cockpitMarkdown(d, Date.now()))
    expect(d.github?.error).toBeUndefined()
    expect(d.vercel?.error).toBeUndefined()
  })

  it('Custom MCP: DeepWiki (public, no auth) — connect and call a read tool', async () => {
    const rc = fakeRoute()
    const res = await call(connectors.routes, rc, 'PUT', '/v1/connectors/custom_mcp', { url: 'https://mcp.deepwiki.com/mcp', extra: { name: 'deepwiki', readOnly: '*' } })
    const c = (await res.json()) as { status?: string; account?: string; tools?: string[]; error?: unknown }
    log('MCP connect', c)
    expect(res.status).toBe(200)
    const run = fakeRun({ db: rc.db })
    const t = connectors.tools?.(run).find((x) => x.name === 'mcp_deepwiki_read_wiki_structure')
    if (t) {
      const out = await t.run({ repoName: 'cloudflare/agents' }, run)
      log('mcp_deepwiki_read_wiki_structure cloudflare/agents', out.content.slice(0, 800))
      expect(out.isError).toBeFalsy()
    }
  })
})

describe.skipIf(!LIVE)('LIVE schedule maths', () => {
  it('cron: next 3 runs in IST', () => {
    const now = Date.now()
    const tz = 'Asia/Kolkata'
    const rows = ['30 7 * * *', '0 9 * * 1-5', '0 18 * * 0', '*/30 * * * *'].map((expr) => {
      const c = parseCron(expr)
      return { cron: expr, description: describeCron(c), next: nextRuns(c, now, tz, 3).map((t) => `${formatLocal(t, tz)} (${isoInZone(t, tz)})`) }
    })
    log(`cron from ${isoInZone(now, tz)}`, rows)
    expect(rows[0]?.next).toHaveLength(3)
  })
})
