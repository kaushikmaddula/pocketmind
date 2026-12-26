/** Core HTTP routes (see shared/protocol.ts for the contract). Module routes are merged in by the DO. */
import { diagnosticLog, recordMobile } from './diagnostic-log'
import { GENERATION_MODEL } from './generation'
import type { MeResponse } from '../../../shared/protocol'
import { PROTOCOL_VERSION } from '../../../shared/protocol'
import type { Route } from '../contracts'
import { attachmentResponse, uploadFromRequest } from './attachments'
import { startChat } from './chat'
import {
  branchConversation,
  deleteConversation,
  getConversation,
  getMessage,
  listAllMessages,
  listConversations,
  listMessages,
  searchMessages,
  updateConversation,
  updateMessage,
} from './conversations'
import type { BrainCore } from './core'
import { importWebBackup } from './importer'
import { registerDevice, sendPush } from './push'
import { sourceSearch } from '../tools/web-search'
import { createLedger, usageSummary } from './usage'
import { VERSION, badRequest, isObj, json, notFound, readJson } from './util'

export function coreRoutes(core: BrainCore): Route[] {
  const db = core.db
  const q = (req: Request, key: string) => new URL(req.url).searchParams.get(key) ?? undefined
  return [
    { method: 'GET', path: '/v1/health', auth: false, handler: () => json({ ok: true, version: VERSION }) },
    {
      method: 'GET',
      path: '/v1/me',
      handler: () => {
        const s = core.settings()
        const me: MeResponse = {
          version: VERSION,
          protocol: PROTOCOL_VERSION,
          timezone: s.timezone,
          features: [
            'chat',
            'single_model',
            'diagnostic_log',
            'resume',
            'branches',
            'project_memory',
            ...(core.env.EXA_API_KEY?.trim() ? ['web_search', 'research', 'source_search'] : []),
            'langgraph',
            ...(core.env.POCKETMIND_TRACE_METADATA === 'true' && core.env.POCKETMIND_LANGSMITH_KEY?.trim() ? ['langsmith_metadata'] : []),
            'search',
            'attachments',
            'approvals',
            'device-actions',
            'push',
            'usage',
            'import',
            `files:${core.files.backend}`,
            ...core.modules.map((m) => `module:${m.name}`),
          ],
        }
        if (s.ownerName) me.name = s.ownerName
        return json(me)
      },
    },

    // Owner-initiated Exa search. No model prompt, memory lookup or chat history.
    {
      method: 'POST',
      path: '/v1/sources',
      handler: async (req, _, ctx) => {
        const body = await readJson(req)
        if (!isObj(body) || typeof body.query !== 'string' || !body.query.trim()) throw badRequest('Enter a public search query.')
        const ledger = createLedger(db, ctx.settings, undefined)
        ledger.check()
        const results = await sourceSearch({ query: body.query, site: body.site, recency: body.recency, count: 7 }, {
          env: ctx.env, signal: req.signal, now: ctx.now, settings: ctx.settings, reserveCost: ledger.reserve, chargeUsage: ledger.charge,
        })
        return Response.json({ results }, { headers: { 'Cache-Control': 'private, no-store' } })
      },
    },

    // ── chat + runs
    { method: 'POST', path: '/v1/chat', handler: async (req) => startChat(core, await readJson(req)) },
    { method: 'GET', path: '/v1/runs/:id', handler: (_req, p) => core.hub.describe(p.id!) },
    {
      method: 'GET',
      path: '/v1/runs/:id/events',
      handler: (req, p) => {
        const after = Number(q(req, 'after') ?? req.headers.get('last-event-id') ?? 0)
        return core.hub.sse(p.id!, Number.isFinite(after) ? after : 0)
      },
    },
    {
      method: 'POST',
      path: '/v1/runs/:id/stop',
      handler: (_req, p) => {
        if (!core.hub.get(p.id!)) throw notFound('Run')
        return json({ ok: true, stopped: core.hub.stop(p.id!) })
      },
    },

    // ── conversations
    {
      method: 'GET',
      path: '/v1/conversations',
      handler: (req) =>
        json(
          listConversations(db, {
            projectId: q(req, 'projectId'),
            q: q(req, 'q'),
            cursor: q(req, 'cursor'),
            limit: Number(q(req, 'limit') ?? 30) || 30,
            archived: q(req, 'archived') === '1' || q(req, 'archived') === 'true',
          }),
        ),
    },
    {
      method: 'GET',
      path: '/v1/conversations/:id',
      handler: (req, p) => {
        const conversation = getConversation(db, p.id!)
        if (!conversation) throw notFound('Conversation')
        const all = q(req, 'all') === '1'
        const messages = all ? listAllMessages(db, p.id!) : listMessages(db, p.id!, { headMessageId: q(req, 'head') })
        return json({ conversation, messages })
      },
    },
    {
      method: 'PATCH',
      path: '/v1/conversations/:id',
      handler: async (req, p) => {
        const body = await readJson(req)
        if (!isObj(body)) throw badRequest('Body must be an object')
        const { summary: _s, summaryUpto: _u, ...patch } = body as Record<string, unknown>
        return json(updateConversation(db, p.id!, patch))
      },
    },
    {
      method: 'DELETE',
      path: '/v1/conversations/:id',
      handler: (_req, p) => {
        if (!getConversation(db, p.id!)) throw notFound('Conversation')
        deleteConversation(db, p.id!)
        return json({ ok: true })
      },
    },
    {
      method: 'POST',
      path: '/v1/conversations/:id/branch',
      handler: async (req, p) => {
        const body = await readJson<{ fromMessageId?: unknown }>(req)
        if (typeof body.fromMessageId !== 'string') throw badRequest('fromMessageId is required')
        return json(branchConversation(db, p.id!, body.fromMessageId), 201)
      },
    },
    {
      method: 'GET',
      path: '/v1/search',
      handler: (req) => {
        const text = q(req, 'q') ?? ''
        return json({ hits: text.trim() ? searchMessages(db, text, Number(q(req, 'limit') ?? 20) || 20) : [] })
      },
    },
    {
      method: 'POST',
      path: '/v1/messages/:id/feedback',
      handler: async (req, p) => {
        const body = await readJson<{ rating?: unknown; reason?: unknown }>(req)
        if (body.rating !== 1 && body.rating !== -1) throw badRequest('rating must be 1 or -1')
        const msg = getMessage(db, p.id!)
        if (!msg) throw notFound('Message')
        const feedback: { rating: 1 | -1; reason?: string } = { rating: body.rating }
        if (typeof body.reason === 'string' && body.reason.trim()) feedback.reason = body.reason.trim().slice(0, 1000)
        updateMessage(db, msg.id, { feedback })
        const conversation = getConversation(db, msg.conversationId)
        // Keep a local rating but never learn a global style from a private or project-scoped reply.
        if (!conversation || conversation.incognito || conversation.projectId || !core.settings().memoryEnabled ||
            (conversation.assistantId && !core.agents.hooks.getAssistant?.(db, conversation.assistantId)?.memory)) return json({ ok: true })
        const updated = getMessage(db, msg.id)!
        const rctx = core.routeContext()
        for (const m of core.modules) {
          if (!m.onFeedback) continue
          core.track(m.onFeedback(updated, feedback, rctx).catch((err) => console.error(`onFeedback ${m.name}`, err)))
        }
        return json({ ok: true })
      },
    },

    // ── attachments + models
    { method: 'POST', path: '/v1/attachments', handler: async (req) => json(await uploadFromRequest(db, core.files, req), 201) },
    {
      method: 'GET',
      path: '/v1/attachments/:id',
      handler: async (_req, p) => {
        const res = await attachmentResponse(db, core.files, p.id!)
        if (!res) throw notFound('Attachment')
        return res
      },
    },
    { method: 'GET', path: '/v1/models', handler: async () => json({ models: (await core.baseModels.catalog()).filter((m) => m.id === GENERATION_MODEL) }) },
    {
      method: 'GET', path: '/v1/diagnostics/log',
      handler: req => json(diagnosticLog(db, Number(q(req, 'before') ?? Number.MAX_SAFE_INTEGER), Number(q(req, 'limit') ?? 100))),
    },
    {
      method: 'POST', path: '/v1/diagnostics/log',
      handler: async req => {
        recordMobile(db, await readJson(req))
        return json({ ok: true })
      },
    },
    { method: 'GET', path: '/v1/diagnostics', handler: async () => json(await diagnostics(core)) },

    // ── settings + usage
    { method: 'GET', path: '/v1/settings', handler: () => json(core.settings()) },
    { method: 'PATCH', path: '/v1/settings', handler: async (req) => json(core.updateSettings(await readJson(req))) },
    {
      method: 'GET',
      path: '/v1/usage',
      handler: (req) => {
        const days = Math.min(Math.max(Number(q(req, 'days') ?? 30) || 30, 1), 365)
        return json(usageSummary(db, core.settings(), days))
      },
    },

    // ── approvals + device actions
    { method: 'GET', path: '/v1/approvals', handler: (req) => json({ approvals: core.desk.list(q(req, 'status')) }) },
    { method: 'GET', path: '/v1/approvals/:id', handler: (_req, p) => json(core.desk.get(p.id!) ?? notFoundThrow('Approval')) },
    {
      method: 'POST',
      path: '/v1/approvals/:id',
      handler: async (req, p) => {
        const { approval, always } = core.desk.decide(p.id!, await readJson(req))
        if (always) {
          const s = core.settings()
          if (!s.autoApproveTools.includes(approval.tool)) core.updateSettings({ autoApproveTools: [...s.autoApproveTools, approval.tool] })
        }
        return json(approval)
      },
    },
    { method: 'GET', path: '/v1/device-actions', handler: (req) => json({ actions: core.desk.listActions(q(req, 'status')) }) },
    {
      method: 'POST',
      path: '/v1/device-actions/:id/result',
      handler: async (req, p) => {
        core.desk.reportAction(p.id!, await readJson(req))
        return json({ ok: true })
      },
    },

    // ── push + import
    {
      method: 'POST',
      path: '/v1/devices',
      handler: async (req) => {
        registerDevice(db, await readJson(req))
        return json({ ok: true })
      },
    },
    {
      method: 'POST',
      path: '/v1/devices/test',
      handler: async () => json(await sendPush(db, core.env.EXPO_ACCESS_TOKEN, 'PocketMind', 'Notifications are working.')),
    },
    {
      method: 'POST',
      path: '/v1/import/web-backup',
      handler: async (req) => json(await importWebBackup(core.routeContext(), core.modules, await readJson(req))),
    },
  ]
}

/** Owner-only health check of every external dependency (no secrets in the output). */
async function diagnostics(core: BrainCore): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { version: VERSION, files: core.files.backend }
  const timed = async (name: string, fn: () => Promise<unknown>) => {
    const t = Date.now()
    try {
      const data = (await fn()) as object
      out[name] = { ok: true, ms: Date.now() - t, ...data }
    } catch (err) {
      out[name] = { ok: false, ms: Date.now() - t, error: err instanceof Error ? err.message.slice(0, 200) : String(err) }
    }
  }
  await Promise.all([
    timed('openrouter', async () => {
      const res = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${core.env.OPENROUTER_API_KEY}` } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = ((await res.json()) as { data?: { usage?: number; limit?: number | null; limit_remaining?: number | null } }).data ?? {}
      return { usageUsd: data.usage, limit: data.limit ?? null, remaining: data.limit_remaining ?? null }
    }),
    timed('catalog', async () => ({ models: (await core.baseModels.catalog()).length })),
    timed('embeddings', async () => {
      const [v] = await core.baseModels.embed(['PocketMind diagnostics'])
      return { dims: v?.length ?? 0 }
    }),
  ])
  out.devices = core.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM devices')?.n ?? 0
  return out
}

function notFoundThrow(what: string): never {
  throw notFound(what)
}
