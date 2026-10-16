/**
 * Live proofs (real GitHub, Vercel, OpenRouter, MCP). Skipped unless LIVE=1. Credentials are read here from the
 * owner's local tools (gh CLI, Vercel CLI auth file, macOS Keychain) and never printed or written anywhere.
 *   LIVE=1 npx vitest run test/agents/live --testTimeout=600000
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/core/api', async () => (await import('../helpers/core')).fakeCore)

import type { Tool } from '../../../src/contracts'
import { connectors } from '../../../src/connectors'
import { cockpitData, cockpitMarkdown } from '../../../src/connectors/cockpit'
import { runCouncil } from '../../../src/agents/council'
import { describeCron, nextRuns, parseCron } from '../../../src/agents/cron'
import { formatLocal, isoInZone } from '../../../src/agents/lib/time'
import { runResearch } from '../../../src/agents/research'
import { call, fakeRoute, fakeRun, testSettings } from '../helpers/fakes'
import { LiveModels, liveSearchTool } from './openrouter'

const LIVE = process.env.LIVE === '1'
const log = (title: string, body: unknown) => {
  const text = `\n===== ${title} =====\n${typeof body === 'string' ? body : JSON.stringify(body, null, 2)}\n`
  if (process.env.LIVE_LOG) appendFileSync(process.env.LIVE_LOG, text)
  else console.log(text)
}
const tool = (run: Parameters<NonNullable<typeof connectors.tools>>[0], name: string) => connectors.tools?.(run).find((t) => t.name === name) as Tool

function ghToken(): string {
  return execFileSync('gh', ['auth', 'token']).toString().trim()
}
function vercelToken(): string {
  return (JSON.parse(readFileSync(`${homedir()}/Library/Application Support/com.vercel.cli/auth.json`, 'utf8')) as { token: string }).token
}
function openrouterKey(): string {
  return execFileSync('security', ['find-generic-password', '-s', 'codex-openrouter-api-key', '-w']).toString().trim()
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

describe.skipIf(!LIVE)('LIVE orchestration (real models via OpenRouter)', () => {
  const settings = testSettings({
    routing: {
      chat: 'anthropic/claude-haiku-5.5',
      quick: 'google/gemini-2.5-flash-lite',
      coding: 'anthropic/claude-haiku-5.5',
      research: 'google/gemini-2.5-flash-lite',
      writing: 'anthropic/claude-haiku-5.5',
      analysis: 'anthropic/claude-haiku-5.5',
      vision: 'google/gemini-2.5-flash-lite',
      image: 'google/gemini-2.5-flash-image',
      math: 'anthropic/claude-haiku-5.5',
      planning: 'google/gemini-2.5-flash-lite',
    },
    helperModel: 'google/gemini-2.5-flash-lite',
    criticModel: 'openai/gpt-5-mini',
  })

  it('smallest call first: one completion', async () => {
    const models = new LiveModels(openrouterKey())
    const r = await models.complete({ model: 'google/gemini-2.5-flash-lite', feature: 'test', maxTokens: 20, messages: [{ role: 'user', content: 'Reply with exactly: pong' }] })
    log('OpenRouter ping', { text: r.text, model: r.model, usage: r.usage })
    expect(r.text.toLowerCase()).toContain('pong')
  })

  it('deep research: planner → parallel researchers (web) → streamed writer → critic', async () => {
    const models = new LiveModels(openrouterKey())
    const run = fakeRun({ models, settings, tools: [liveSearchTool(models)] })
    const t0 = Date.now()
    const out = await runResearch(run, { question: 'Which is cheaper to run per month in India in 2026 for a solo developer: Cloudflare Workers Paid or Vercel Pro? Give prices in USD and INR.', depth: 'quick', stream: true })
    const streamed = run.events.filter((e) => e.type === 'text').length
    log('research plan', out.questions)
    log('research steps', [...run.steps.values()].map((s) => `${s.kind}/${s.name ?? ''} [${s.status}] ${s.title}${s.model ? ` (${s.model})` : ''}${s.costUsd ? ` $${s.costUsd.toFixed(4)}` : ''}`))
    log('research answer', out.text)
    log('research meta', { seconds: Math.round((Date.now() - t0) / 1000), sources: out.citations.length, streamedChunks: streamed, criticIssues: out.issues, costUsd: Number(models.spent.toFixed(4)), modelCalls: models.calls })
    expect(out.text.length).toBeGreaterThan(200)
    expect(streamed).toBeGreaterThan(1)
  })

  it('council: three models in parallel, judge merges and lists disagreements', async () => {
    const models = new LiveModels(openrouterKey())
    const run = fakeRun({ models, settings })
    const q = 'I have ₹20 lakh. Should I prepay my 8.6% home loan or invest in a Nifty 50 index fund? Answer in under 120 words.'
    const out = await runCouncil(run, {
      messages: [
        { role: 'system', content: 'You advise an Indian salaried software developer (new tax regime). Be specific and brief.' },
        { role: 'user', content: q },
      ],
      question: q,
      models: ['google/gemini-2.5-flash-lite', 'deepseek/deepseek-v4-flash', 'openai/gpt-5-mini'],
      judgeModel: 'anthropic/claude-haiku-5.5',
      stream: true,
      maxTokens: 600,
    })
    log('council members', out.answers.map((a) => ({ model: a.model, error: a.error, costUsd: a.costUsd, preview: a.text.slice(0, 160) })))
    log('council judged answer', out.text)
    log('council meta', { costUsd: Number(models.spent.toFixed(4)), judge: out.model })
    expect(out.answers.filter((a) => !a.error).length).toBeGreaterThanOrEqual(2)
    expect(out.text).toMatch(/disagree/i)
  })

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
