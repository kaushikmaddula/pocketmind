/** Weekly review: what got done, what's stuck, and what the AI cost — from tasks, schedules, GitHub/Vercel and usage. */
import { GENERATION_MODEL } from '../core/generation'
import type { Db, RunContext } from '../contracts'
import * as core from '../core/api'
import { github } from '../connectors/github'
import { isConnected } from '../connectors/store'
import { FAILED_STATES, stateOf, vercel } from '../connectors/vercel'
import { cockpitData, cockpitMarkdown } from '../connectors/cockpit'
import { clip, errorMessage } from './lib/ctx'
import { ownerSystem } from './lib/harness'
import { optionalCore } from './lib/optional-core'
import { localDate, safeTz } from './lib/time'
import { listTasks } from './tasks'

const WEEK = 7 * 86_400_000

/** Core may expose `getUsageSummary(db, days)` (same shape as GET /v1/usage). */
function usageSummary(db: Db): { monthUsd?: number; byDay?: { day: string; usd: number }[]; byFeature?: { feature: string; usd: number }[] } | undefined {
  const fn = optionalCore<(db: Db, days: number) => ReturnType<typeof usageSummary>>('getUsageSummary')
  if (!fn) return undefined
  try {
    return fn(db, 7)
  } catch {
    return undefined
  }
}

export function taskDigest(db: Db, since: number): { text: string; costUsd: number } {
  const tasks = listTasks(db, { since, limit: 200 }).filter((t) => t.createdAt >= since)
  const done = tasks.filter((t) => t.status === 'done' && t.kind !== 'briefing' && t.kind !== 'review')
  const failed = tasks.filter((t) => t.status === 'error')
  const stuck = tasks.filter((t) => t.status === 'waiting' || t.status === 'running' || t.status === 'queued')
  const alerts = tasks.filter((t) => t.kind === 'watch' && t.result?.startsWith('**Condition met'))
  const costUsd = tasks.reduce((s, t) => s + t.costUsd, 0)
  const list = (xs: typeof tasks) => xs.slice(0, 12).map((t) => `- ${t.title}${t.error ? ` — ${clip(t.error, 120)}` : ''}`).join('\n') || '- none'
  return {
    costUsd,
    text: [
      `Tasks this week: ${tasks.length} (${done.length} done, ${failed.length} failed, ${stuck.length} still open). Background task spend: $${costUsd.toFixed(2)}.`,
      `### Done\n${list(done)}`,
      `### Failed\n${list(failed)}`,
      `### Still open / waiting on the owner\n${list(stuck)}`,
      alerts.length ? `### Watch alerts that fired\n${list(alerts)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}

export async function devWeek(ctx: RunContext, since: number): Promise<string> {
  const parts: string[] = []
  const day = new Date(since).toISOString().slice(0, 10)
  if (isConnected(ctx.db, 'github')) {
    try {
      const gh = await github(ctx)
      const login = gh.login ?? (await gh.viewer()).login
      const [merged, opened, closedIssues] = await Promise.all([
        gh.search(`is:pr author:${login} merged:>=${day}`, 30),
        gh.search(`is:pr author:${login} created:>=${day}`, 30),
        gh.search(`is:issue involves:${login} closed:>=${day}`, 30),
      ])
      parts.push(
        `GitHub: ${merged.total_count} PRs merged, ${opened.total_count} opened, ${closedIssues.total_count} issues closed.`,
        merged.items.slice(0, 10).map((i) => `- merged ${i.repository_url.split('/').slice(-2).join('/')}#${i.number} ${i.title}`).join('\n'),
      )
    } catch (err) {
      parts.push(`GitHub unavailable: ${errorMessage(err)}`)
    }
  }
  if (isConnected(ctx.db, 'vercel')) {
    try {
      const v = await vercel(ctx)
      const deps = (await v.deployments({ limit: 100 })).filter((d) => d.created >= since)
      const failed = deps.filter((d) => FAILED_STATES.has(stateOf(d)))
      const prod = deps.filter((d) => d.target === 'production' && stateOf(d) === 'READY')
      parts.push(`Vercel: ${deps.length} deployments (${prod.length} to production, ${failed.length} failed or blocked).`)
    } catch (err) {
      parts.push(`Vercel unavailable: ${errorMessage(err)}`)
    }
  }
  if (isConnected(ctx.db, 'github') || isConnected(ctx.db, 'vercel')) {
    const now = await cockpitData(ctx).catch(() => undefined)
    if (now) parts.push(`Broken right now:\n${cockpitMarkdown(now, ctx.now().getTime())}`)
  }
  return parts.filter(Boolean).join('\n')
}

export async function buildReview(ctx: RunContext): Promise<{ markdown: string; headline: string; costUsd: number }> {
  const s = ctx.settings()
  const now = ctx.now().getTime()
  const since = now - WEEK
  const gather = ctx.step('tool', 'Collecting the week')
  const tasks = taskDigest(ctx.db, since)
  const dev = await devWeek(ctx, since)
  const usage = usageSummary(ctx.db)
  const spend = usage?.byDay
    ? `AI spend last 7 days: $${usage.byDay.reduce((a, d) => a + d.usd, 0).toFixed(2)}${usage.byFeature?.length ? ` (top: ${usage.byFeature.slice(0, 4).map((f) => `${f.feature} $${f.usd.toFixed(2)}`).join(', ')})` : ''}. Budget: $${s.budget.dailyUsd}/day, $${s.budget.monthlyUsd}/month.`
    : `AI spend on background tasks: $${tasks.costUsd.toFixed(2)} (chat spend is in Settings → Usage). Budget: $${s.budget.dailyUsd}/day, $${s.budget.monthlyUsd}/month.`
  gather.done()

  const system = await ownerSystem(ctx, 'Write my weekly review', GENERATION_MODEL)
  const loop = await core.runAgentLoop(ctx, {
    model: GENERATION_MODEL,
    feature: 'review',
    streamToOwner: true,
    maxSteps: 1,
    maxTokens: 2000,
    tools: [],
    messages: [
      ...system,
      {
        role: 'system',
        content: [
          `Write the owner's weekly review for the week ending ${localDate(now, safeTz(s.timezone))}.`,
          'Sections: **What got done** (concrete wins), **What\'s stuck** (and the one next action for each), **AI spend** (one line, flag if over budget pace), **Focus for next week** (max 3 bullets, based on what is stuck or broken).',
          'Be honest and brief; no praise padding. Use only the data given.',
        ].join('\n'),
      },
      { role: 'user', content: [`# Brain tasks\n${tasks.text}`, dev ? `# Projects\n${dev}` : '', `# Spend\n${spend}`].filter(Boolean).join('\n\n') },
    ],
  })
  const markdown = loop.text.trim() || `${tasks.text}\n\n${dev}\n\n${spend}`
  const headline = markdown.split('\n').find((l) => l.trim() && !l.startsWith('#'))?.replace(/[*#]/g, '').trim() ?? 'Your weekly review is ready'
  return { markdown, headline, costUsd: loop.usage?.costUsd ?? 0 }
}
