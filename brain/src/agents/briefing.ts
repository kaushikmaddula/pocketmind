/**
 * Morning briefing: calendar + important mail (Google), project health (GitHub/Vercel), what's pending on the Brain,
 * then a writer with the owner's personal context adds weather and a few items matching their interests.
 */
import { GENERATION_MODEL } from '../core/generation'
import type { Approval, Briefing } from '../../../shared/protocol'
import type { Db, Route, RunContext, SqlValue } from '../contracts'
import * as core from '../core/api'
import { cockpitData, cockpitMarkdown } from '../connectors/cockpit'
import { googleBriefingData } from '../connectors/google'
import { isConnected } from '../connectors/store'
import { clip } from './lib/ctx'
import { ownerSystem } from './lib/harness'
import { optionalCore } from './lib/optional-core'
import { handle, json, notFound } from './lib/http'
import { formatLocal, localDate, safeTz } from './lib/time'
import { resolveTools } from './roles'
import { listTasks } from './tasks'

export const BRIEFING_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS briefings (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    markdown TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS briefings_by_time ON briefings (created_at)`,
]

export const DEFAULT_SECTIONS = ['calendar', 'mail', 'weather', 'dev', 'tasks', 'interests']

type Row = Record<string, SqlValue>

export function latestBriefing(db: Db): Briefing | undefined {
  const r = db.one<Row>(`SELECT * FROM briefings ORDER BY created_at DESC LIMIT 1`)
  return r ? { id: String(r.id), date: String(r.date), markdown: String(r.markdown), createdAt: Number(r.created_at) } : undefined
}

/**
 * Core owns approvals; it may expose `listApprovals(db, { status })` in core/api.ts. Until then the briefing simply
 * leaves approvals out instead of reading core's tables.
 */
export function pendingApprovals(db: Db): Approval[] | undefined {
  const fn = optionalCore<(db: Db, opts: { status: string }) => Approval[]>('listApprovals')
  if (!fn) return undefined
  try {
    return fn(db, { status: 'pending' })
  } catch {
    return undefined
  }
}

export function brainStatus(db: Db, now: number): string {
  const lines: string[] = []
  const approvals = pendingApprovals(db)
  if (approvals?.length) lines.push(`Waiting for your approval (${approvals.length}): ${approvals.slice(0, 5).map((a) => a.title).join('; ')}`)
  const waiting = listTasks(db, { status: ['waiting'], limit: 10 })
  const running = listTasks(db, { status: ['running', 'queued'], limit: 10 })
  const since = now - 24 * 3_600_000
  const finished = listTasks(db, { status: ['done', 'error'], since, limit: 20 }).filter((t) => t.kind !== 'briefing')
  if (waiting.length) lines.push(`Tasks waiting on you: ${waiting.map((t) => t.title).join('; ')}`)
  if (running.length) lines.push(`Still running: ${running.map((t) => t.title).join('; ')}`)
  if (finished.length) lines.push(`Finished since yesterday: ${finished.map((t) => `${t.title}${t.status === 'error' ? ' (failed)' : ''}`).join('; ')}`)
  return lines.join('\n') || 'Nothing pending.'
}

export interface BriefingOutcome extends Briefing {
  headline: string
  costUsd: number
}

export async function buildBriefing(ctx: RunContext): Promise<BriefingOutcome> {
  const s = ctx.settings()
  const tz = safeTz(s.timezone)
  const now = ctx.now().getTime()
  const sections = new Set(s.briefing?.sections?.length ? s.briefing.sections : DEFAULT_SECTIONS)

  const gather = ctx.step('tool', 'Gathering calendar, mail and project status')
  const [google, dev] = await Promise.all([
    sections.has('calendar') || sections.has('mail') ? googleBriefingData(ctx) : Promise.resolve({} as Awaited<ReturnType<typeof googleBriefingData>>),
    sections.has('dev') && (isConnected(ctx.db, 'github') || isConnected(ctx.db, 'vercel')) ? cockpitData(ctx).catch(() => undefined) : Promise.resolve(undefined),
  ])
  const data: string[] = []
  if (sections.has('calendar')) data.push(`## Calendar today\n${google.events ?? (isConnected(ctx.db, 'google') ? `(unavailable: ${google.error ?? 'unknown error'})` : '(Google not connected — skip this section)')}`)
  if (sections.has('mail')) data.push(`## Important unread mail (last 24h)\n${google.mail ?? (isConnected(ctx.db, 'google') ? `(unavailable: ${google.error ?? 'unknown error'})` : '(Google not connected — skip this section)')}`)
  if (dev) data.push(`## Projects (GitHub/Vercel)\n${cockpitMarkdown(dev, now)}`)
  if (sections.has('tasks')) data.push(`## PocketMind\n${brainStatus(ctx.db, now)}`)
  gather.done(`${data.length} sections`)

  const system = await ownerSystem(ctx, 'Write my morning briefing', GENERATION_MODEL)
  const tools = resolveTools(ctx.tools(), ['weather', 'web_search', 'web_fetch', 'get_time'])
  const extras = [
    sections.has('weather') ? "- Today's weather where the owner lives (use the weather tool; the city is in your context/profile — skip if unknown). One line: conditions, high/low °C, rain chance, and whether to carry an umbrella." : '',
    sections.has('interests') ? "- 2–3 short items from the last 24–48 hours that match the owner's interests and work from the profile (use web_search; one line each with a link). Skip generic headlines." : '',
  ].filter(Boolean)
  const loop = await core.runAgentLoop(ctx, {
    model: GENERATION_MODEL,
    feature: 'briefing',
    // Never use inbox, calendar or saved interests as a public query.
    onlineQuery: sections.has('interests') ? 'Latest technology and business news from the past 24 hours' : undefined,
    webOff: s.webSearchDefault === 'off',
    streamToOwner: true,
    maxSteps: 6,
    maxTokens: 2500,
    tools,
    messages: [
      ...system,
      {
        role: 'system',
        content: [
          `You write the owner's morning briefing for ${formatLocal(now, tz, { time: false })}. It is read on a phone in under a minute.`,
          'Format: a one-line headline first (the single most important thing today), then short sections with bullets. Most urgent first. Skip any section that has nothing useful — never write "nothing to report" padding.',
          'Use only the data given and what your tools return. Times in the owner\'s time zone.',
          extras.length ? `Also add:\n${extras.join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      },
      { role: 'user', content: data.join('\n\n') || 'No connected accounts yet.' },
    ],
  })
  const markdown = loop.text.trim() || data.join('\n\n')
  const headline = markdown.split('\n').find((l) => l.trim())?.replace(/^[#*\s]+|\*+$/g, '') ?? 'Your briefing is ready'
  const id = core.newId()
  ctx.db.run(`INSERT INTO briefings (id, date, markdown, created_at) VALUES (?, ?, ?, ?)`, id, localDate(now, tz), markdown, now)
  // keep ~2 months of briefings
  ctx.db.run(`DELETE FROM briefings WHERE created_at < ?`, now - 62 * 86_400_000)
  return { id, date: localDate(now, tz), markdown, createdAt: now, headline: clip(headline, 200), costUsd: loop.usage?.costUsd ?? 0 }
}

export const briefingReadRoutes: Route[] = [
  {
    method: 'GET',
    path: '/v1/briefing',
    handler: handle((_req, _p, ctx) => {
      const b = latestBriefing(ctx.db)
      if (!b) throw notFound('Briefing')
      return json(b)
    }),
  },
]
