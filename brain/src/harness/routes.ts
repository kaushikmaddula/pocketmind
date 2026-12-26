/**
 * Harness HTTP routes: /v1/memories, /v1/profile (+ interview), /v1/style.
 *
 * Additive protocol notes (documented in the agent report):
 *   POST /v1/profile/interview → { conversationId, created, question } (JSON, not SSE): the client opens that
 *        conversation and chats via /v1/chat; the first question is already posted as an assistant message.
 *   GET  /v1/memories?kind=<MemoryKind> filter; responses of ?q= include `score` per memory.
 *   DELETE /v1/memories → { ok, removed }.
 *   POST /v1/memories/curate → CurateReport (runs the curator now).
 */
import type { ErrorCode, MemoryKind, StyleCard } from '../../../shared/protocol'
import { BrainError, type Route, type RouteContext } from '../contracts'
import { appendMessage, createConversation, getConversation } from '../core/api'
import { warn } from './helper'
import { curateMemories } from './memory/curate'
import { embedOne } from './memory/embed'
import { searchMemories } from './memory/retrieve'
import { cleanMemoryText, saveMemory } from './memory/save'
import { clearMemories, deleteMemory, getMemory, guessKind, isMemoryKind, listMemories, publicMemory, updateMemory, type MemoryPatch } from './memory/store'
import { firstQuestion, validateProfileMarkdown } from './profile'
import { getInterview, getProfile, getStyle, putInterview, putProfile, putStyle } from './state'
import { sanitizeCard } from './style'
import { asBool, asString, isRecord } from './text'

export const TIMER_CURATE = 'harness:curate'
export const TIMER_STYLE = 'harness:style-refresh'
const HOUR = 3_600_000
export const CURATE_EVERY = 24 * HOUR
export const STYLE_EVERY = 7 * 24 * HOUR

/** Arms the daily curator and weekly style refresh if they aren't scheduled (there is no module start hook yet). */
export function ensureTimers(ctx: Pick<RouteContext, 'timers' | 'now'>): void {
  try {
    const keys = new Set(ctx.timers.list('harness:').map((t) => t.key))
    const now = ctx.now().getTime()
    if (!keys.has(TIMER_CURATE)) ctx.timers.set(TIMER_CURATE, now + HOUR)
    if (!keys.has(TIMER_STYLE)) ctx.timers.set(TIMER_STYLE, now + STYLE_EVERY)
  } catch (err) {
    warn('timers', err)
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status })

function fail(code: ErrorCode, message: string, status: number): Response {
  return json({ error: { code, message } }, status)
}

async function body(req: Request): Promise<Record<string, unknown>> {
  const raw: unknown = await req.json().catch(() => null)
  if (!isRecord(raw)) throw new BrainError('bad_request', 'Body must be a JSON object', false, 400)
  return raw
}

/** Wraps a handler: arms timers, maps BrainError / bad input to the protocol's error shape. */
function handle(fn: (req: Request, params: Record<string, string>, ctx: RouteContext) => Promise<Response> | Response): Route['handler'] {
  return async (req, params, ctx) => {
    ensureTimers(ctx)
    try {
      return await fn(req, params, ctx)
    } catch (err) {
      if (err instanceof BrainError) return fail(err.code, err.message, err.status)
      warn(`${req.method} ${new URL(req.url).pathname}`, err)
      return fail('internal', 'Something went wrong', 500)
    }
  }
}

function memoryPatch(raw: Record<string, unknown>): MemoryPatch {
  const patch: MemoryPatch = {}
  if (raw.text !== undefined) patch.text = cleanMemoryText(asString(raw.text) ?? '')
  if (raw.kind !== undefined) {
    if (!isMemoryKind(raw.kind)) throw new BrainError('bad_request', 'Unknown memory kind', false, 400)
    patch.kind = raw.kind
  }
  if (raw.pinned !== undefined) patch.pinned = asBool(raw.pinned)
  return patch
}

export const harnessRoutes: Route[] = [
  // ── memories ──
  {
    method: 'GET',
    path: '/v1/memories',
    handler: handle(async (req, _p, ctx) => {
      const url = new URL(req.url)
      const q = url.searchParams.get('q')?.trim()
      const kind = url.searchParams.get('kind')
      const projectId = url.searchParams.has('projectId') ? url.searchParams.get('projectId') || null : undefined
      if (kind && !isMemoryKind(kind)) return fail('bad_request', 'Unknown memory kind', 400)
      if (!q) return json({ memories: listMemories(ctx.db, { projectId, kind: (kind || undefined) as MemoryKind | undefined }).map(publicMemory) })
      const vec = await embedOne(ctx.models, q)
      const hits = searchMemories(ctx.db, { text: q, ...(vec ? { message: vec } : {}) }, ctx.now().getTime(), 50, projectId).filter((h) => !kind || h.memory.kind === kind)
      return json({ memories: hits.map((h) => ({ ...publicMemory(h.memory), score: h.score })) })
    }),
  },
  {
    method: 'POST',
    path: '/v1/memories',
    handler: handle(async (req, _p, ctx) => {
      const b = await body(req)
      const text = cleanMemoryText(asString(b.text) ?? '')
      if (b.kind !== undefined && !isMemoryKind(b.kind)) return fail('bad_request', 'Unknown memory kind', 400)
      const kind = isMemoryKind(b.kind) ? b.kind : guessKind(text)
      const projectId = asString(b.projectId)?.trim()
      if (b.projectId !== undefined && (!projectId || projectId.length > 200)) return fail('bad_request', 'Invalid project ID', 400)
      const res = await saveMemory(ctx.db, ctx.models, { text, kind, projectId, pinned: asBool(b.pinned), source: 'manual' }, ctx.now().getTime())
      return json(publicMemory(res.memory), res.outcome === 'created' ? 201 : 200)
    }),
  },
  {
    method: 'POST',
    path: '/v1/memories/curate',
    handler: handle(async (_req, _p, ctx) => json(await curateMemories(ctx))),
  },
  {
    method: 'PATCH',
    path: '/v1/memories/:id',
    handler: handle(async (req, params, ctx) => {
      const id = params.id ?? ''
      if (!getMemory(ctx.db, id)) return fail('not_found', 'Memory not found', 404)
      const patch = memoryPatch(await body(req))
      if (patch.text !== undefined) patch.embedding = (await embedOne(ctx.models, patch.text)) ?? null
      const next = updateMemory(ctx.db, id, patch, ctx.now().getTime())
      return next ? json(publicMemory(next)) : fail('not_found', 'Memory not found', 404)
    }),
  },
  {
    method: 'DELETE',
    path: '/v1/memories/:id',
    handler: handle((_req, params, ctx) => (deleteMemory(ctx.db, params.id ?? '') ? json({ ok: true }) : fail('not_found', 'Memory not found', 404))),
  },
  {
    method: 'DELETE',
    path: '/v1/memories',
    handler: handle((_req, _p, ctx) => json({ ok: true, removed: clearMemories(ctx.db) })),
  },

  // ── profile ──
  {
    method: 'GET',
    path: '/v1/profile',
    handler: handle((_req, _p, ctx) => json(getProfile(ctx))),
  },
  {
    method: 'PUT',
    path: '/v1/profile',
    handler: handle(async (req, _p, ctx) => {
      const b = await body(req)
      let markdown: string
      try {
        markdown = validateProfileMarkdown(b.markdown)
      } catch (err) {
        return fail('bad_request', err instanceof Error ? err.message : 'Invalid profile', 400)
      }
      const current = getProfile(ctx)
      return json(putProfile(ctx, { markdown, updatedAt: ctx.now().getTime(), interviewDone: b.interviewDone === undefined ? current.interviewDone : asBool(b.interviewDone) }))
    }),
  },
  {
    method: 'POST',
    path: '/v1/profile/interview',
    handler: handle(async (_req, _p, ctx) => {
      const state = getInterview(ctx)
      const profile = getProfile(ctx)
      if (state && !profile.interviewDone) {
        const existing = getConversation(ctx.db, state.conversationId)
        if (existing && !existing.archived) return json({ conversationId: existing.id, created: false })
      }
      const question = await firstQuestion(ctx)
      const now = ctx.now().getTime()
      const conversation = createConversation(ctx.db, { title: 'About me' })
      appendMessage(ctx.db, { conversationId: conversation.id, role: 'assistant', text: question, status: 'complete' })
      putInterview(ctx, { conversationId: conversation.id, startedAt: now })
      // a new interview after a finished one fills gaps; it is "done" again when the interviewer says so
      if (profile.interviewDone) putProfile(ctx, { ...profile, interviewDone: false })
      return json({ conversationId: conversation.id, created: true, question }, 201)
    }),
  },

  // ── style ──
  {
    method: 'GET',
    path: '/v1/style',
    handler: handle((_req, _p, ctx) => json(getStyle(ctx))),
  },
  {
    method: 'PUT',
    path: '/v1/style',
    handler: handle(async (req, _p, ctx) => {
      const b = await body(req)
      if (!Array.isArray(b.rules)) return fail('bad_request', 'rules must be an array of strings', 400)
      const card: StyleCard = sanitizeCard({ rules: b.rules, examples: Array.isArray(b.examples) ? b.examples : getStyle(ctx).examples }, ctx.now().getTime())
      return json(putStyle(ctx, card))
    }),
  },
]
