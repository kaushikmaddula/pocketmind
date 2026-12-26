/** Orchestration tools the main chat can call: spawn_agents, deep_research, create_schedule, list_tasks. */
import type { Citation } from '../../../shared/protocol'
import type { RunContext, Tool, ToolResult } from '../contracts'
import { CronError, describeCron, nextRuns, parseCron } from './cron'
import { clip, errorMessage, mapLimit } from './lib/ctx'
import { selfJson } from './lib/self'
import { formatLocal, safeTz } from './lib/time'
import { isRole, ROLES } from './roles'
import { listSchedules } from './schedules'
import { runAgent } from './subagent'
import { listTasks } from './tasks'
import type { AgentRole } from '../contracts'

const SPAWNABLE = (Object.keys(ROLES) as AgentRole[]).filter((r) => r !== 'writer')

export function agentTools(): Tool[] {
  return [
    {
      name: 'spawn_agents',
      description: [
        'Run 1–5 specialist subagents in parallel and get their results. Use for work that splits into independent parts',
        '(e.g. research three options at once, have a coder and an analyst work separately, get a critic\'s check).',
        `Roles: ${SPAWNABLE.map((r) => `${r} (${ROLES[r].brief.split('.')[0]})`).join('; ')}.`,
      ].join(' '),
      parameters: {
        type: 'object',
        required: ['agents'],
        properties: {
          agents: {
            type: 'array',
            minItems: 1,
            maxItems: 5,
            items: {
              type: 'object',
              required: ['role', 'task'],
              properties: {
                role: { type: 'string', enum: SPAWNABLE },
                task: { type: 'string', description: 'self-contained task; include every detail the agent needs' },
                context: { type: 'string', description: 'findings or constraints to pass along' },
              },
            },
          },
        },
      },
      risk: 'read',
      title: (a) => `Running ${Array.isArray(a.agents) ? a.agents.length : ''} agents in parallel`,
      async run(args, ctx) {
        const raw = Array.isArray(args.agents) ? (args.agents as Record<string, unknown>[]) : []
        const specs = raw
          .filter((a) => a && typeof a.task === 'string' && a.task.trim())
          .slice(0, 5)
          .map((a) => ({
            role: isRole(a.role) && a.role !== 'writer' ? a.role : ('custom' as AgentRole),
            task: String(a.task),
            context: typeof a.context === 'string' ? a.context : undefined,
          }))
        if (!specs.length) return { content: 'Give at least one agent with a role and a task.', isError: true }
        // The model writes these tasks from private context. A child may only reuse a validated parent query.
        const settled = await mapLimit(specs, 5, (spec) => runAgent(spec, ctx, { publicQuery: ctx.webSession?.query ?? '' }))
        const citations: Citation[] = []
        const parts = settled.map((r, i) => {
          const spec = specs[i]
          if (r.status === 'rejected') return `## Agent ${i + 1} (${spec?.role}) failed\n${errorMessage(r.reason)}`
          citations.push(...r.value.citations)
          return `## Agent ${i + 1}: ${ROLES[r.value.role].label} — ${clip(spec?.task ?? '', 80)}\n(model ${r.value.model}, $${r.value.costUsd.toFixed(3)})\n\n${r.value.text}`
        })
        const total = settled.reduce((s, r) => s + (r.status === 'fulfilled' ? r.value.costUsd : 0), 0)
        return { content: clip(parts.join('\n\n'), 24_000), citations, display: `${specs.length} agents, $${total.toFixed(3)}` }
      },
    },
    {
      name: 'deep_research',
      description:
        'Start a deep research report that runs in the background (planner → parallel researchers → writer → critic, all cited). Returns a task id immediately; the report is posted to this chat and the owner gets a notification. Use for big questions that need many sources; answer simple ones directly.',
      parameters: {
        type: 'object',
        required: ['question'],
        properties: {
          question: { type: 'string', description: 'the full research question with all constraints' },
          depth: { type: 'string', enum: ['quick', 'standard', 'deep'], description: 'Up to 1 Exa query for quick, 2 for standard, 3 for deep. Source counts vary.' },
        },
      },
      risk: 'read',
      title: () => 'Starting background research',
      async run(args, ctx) {
        // Do not forward a model-generated prompt built from memory or private tools to a public task.
        if (ctx.incognito || ctx.hasAttachments || ctx.webOff) return { content: 'Exa research is disabled for this request.', isError: true }
        const question = ctx.webSession?.query ?? (typeof args.question === 'string' ? args.question.trim() : '')
        if (!question) return { content: 'question is required', isError: true }
        const depth = ['quick', 'standard', 'deep'].includes(String(args.depth)) ? String(args.depth) : 'standard'
        const task = await selfJson<{ id: string; title: string }>(ctx.env, '/v1/tasks', {
          kind: 'research',
          prompt: question,
          depth,
          conversationId: ctx.incognito ? undefined : ctx.conversationId,
          notify: true,
        })
        return {
          content: `Started background research task ${task.id} (${depth}). Tell the owner it is running, it will appear in Tasks and in this chat when done, and they will get a notification. Do not wait for it.`,
          display: `Research task ${task.id}`,
        }
      },
    },
    {
      name: 'create_schedule',
      description: [
        'Create a recurring job in the owner\'s time zone with a 5-field cron ("min hour day month weekday").',
        'Examples: "30 7 * * *" every day 07:30; "0 9 * * 1-5" weekdays 09:00; "0 18 * * 0" Sundays 18:00; "*/30 * * * *" every 30 minutes.',
        'Kinds: prompt = run the prompt and notify; watch = check something and notify only when "condition" becomes true (price drops, a site changes, a deploy fails), repeats are not re-sent;',
        'briefing = morning briefing; review = weekly review. The owner approves before it is saved.',
      ].join(' '),
      parameters: {
        type: 'object',
        required: ['kind', 'cron'],
        properties: {
          kind: { type: 'string', enum: ['prompt', 'watch', 'briefing', 'review'] },
          cron: { type: 'string' },
          title: { type: 'string' },
          prompt: { type: 'string', description: 'what to do each run (required for prompt and watch)' },
          condition: { type: 'string', description: 'watch only, e.g. "iPhone 17 256GB below ₹70,000 on Amazon.in or Flipkart"' },
          assistantId: { type: 'string' },
        },
      },
      risk: 'draft',
      title: (a) => `Scheduling ${a.title ?? a.kind}`,
      preview: (a) => schedulePreview(a),
      editable: (a) => ({ title: typeof a.title === 'string' ? a.title : '', prompt: typeof a.prompt === 'string' ? a.prompt : '', condition: typeof a.condition === 'string' ? a.condition : '' }),
      async run(args, ctx) {
        return createScheduleTool(args, ctx)
      },
    },
    {
      name: 'list_tasks',
      description: 'List the owner\'s background tasks (research, agents, schedule runs) and schedules, with status and results.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['active', 'done', 'error', 'all'], description: 'default all' },
          includeSchedules: { type: 'boolean', description: 'default true' },
        },
      },
      risk: 'read',
      title: () => 'Checking your tasks',
      async run(args, ctx) {
        const tz = safeTz(ctx.settings().timezone)
        const filter = String(args.status ?? 'all')
        const status = filter === 'active' ? (['queued', 'running', 'waiting'] as const) : filter === 'done' ? (['done'] as const) : filter === 'error' ? (['error'] as const) : undefined
        const tasks = listTasks(ctx.db, { status: status ? [...status] : undefined, limit: 20 })
        const lines = tasks.map((t) => `- [${t.status}] ${t.kind}: ${t.title} (${formatLocal(t.createdAt, tz)}, $${t.costUsd.toFixed(3)}) id ${t.id}${t.result ? `\n  ${clip(t.result.replace(/\s+/g, ' '), 200)}` : ''}${t.error ? `\n  error: ${t.error}` : ''}`)
        const out = [`## Tasks (${tasks.length})`, lines.join('\n') || 'None.']
        if (args.includeSchedules !== false) {
          const schedules = listSchedules(ctx.db)
          out.push(
            `## Schedules (${schedules.length})`,
            schedules
              .map((s) => `- ${s.enabled ? '▶︎' : '⏸'} ${s.title} [${s.kind}] ${s.cron}${s.nextRunAt ? ` — next ${formatLocal(s.nextRunAt, tz)}` : ''} id ${s.id}`)
              .join('\n') || 'None.',
          )
        }
        return { content: out.join('\n') }
      },
    },
  ]
}

async function createScheduleTool(args: Record<string, unknown>, ctx: RunContext): Promise<ToolResult> {
  const tz = safeTz(ctx.settings().timezone)
  const cron = typeof args.cron === 'string' ? args.cron.trim() : ''
  const kind = String(args.kind ?? 'prompt')
  let runs: number[]
  let description: string
  try {
    const c = parseCron(cron)
    runs = nextRuns(c, ctx.now().getTime(), tz, 3)
    description = describeCron(c)
  } catch (err) {
    return { content: `Invalid cron "${cron}": ${err instanceof CronError ? err.message : errorMessage(err)}. Fix it and try again.`, isError: true }
  }
  if (!runs.length) return { content: `"${cron}" never runs. Pick another schedule.`, isError: true }
  if ((kind === 'prompt' || kind === 'watch') && !(typeof args.prompt === 'string' && args.prompt.trim())) return { content: 'prompt is required for this kind', isError: true }
  if (kind === 'watch' && !(typeof args.condition === 'string' && args.condition.trim())) return { content: 'condition is required for a watch', isError: true }
  const title = scheduleTitle(args)
  const s = await selfJson<{ id: string; nextRunAt?: number }>(ctx.env, '/v1/schedules', {
    kind,
    cron,
    title,
    prompt: typeof args.prompt === 'string' && args.prompt.trim() ? args.prompt : undefined,
    condition: typeof args.condition === 'string' && args.condition.trim() ? args.condition : undefined,
    assistantId: typeof args.assistantId === 'string' ? args.assistantId : undefined,
  })
  return { content: `Scheduled "${title}" (${description}, id ${s.id}). Next run ${s.nextRunAt ? formatLocal(s.nextRunAt, tz) : formatLocal(runs[0] as number, tz)}.`, display: 'Schedule saved' }
}

function scheduleTitle(args: Record<string, unknown>): string {
  const kind = String(args.kind ?? 'prompt')
  if (typeof args.title === 'string' && args.title.trim()) return args.title.trim()
  return kind === 'briefing' ? 'Morning briefing' : kind === 'review' ? 'Weekly review' : clip(String(args.prompt ?? ''), 60)
}

/** Approval card for create_schedule: what runs, when (next three times in the owner's zone), and the condition. */
export function schedulePreview(args: Record<string, unknown>, now = Date.now(), tz = 'Asia/Kolkata'): string {
  const cron = typeof args.cron === 'string' ? args.cron.trim() : ''
  let when: string
  try {
    const c = parseCron(cron)
    when = `${describeCron(c)} (${tz})\nNext runs: ${nextRuns(c, now, tz, 3).map((t) => formatLocal(t, tz)).join(' · ')}`
  } catch (err) {
    when = `Invalid cron "${cron}": ${errorMessage(err)}`
  }
  return [
    `New ${String(args.kind ?? 'prompt')} schedule: **${scheduleTitle(args)}**`,
    when,
    args.prompt ? `\nEach run: ${String(args.prompt)}` : '',
    args.condition ? `Notify only when: ${String(args.condition)}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}
