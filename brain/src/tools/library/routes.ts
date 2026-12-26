/**
 * Library HTTP routes (tools module owns /v1/library):
 *   GET    /v1/library?projectId=   → { items: LibraryItem[] }
 *   POST   /v1/library              → LibraryItem (201, status "processing"; ingestion continues in the background)
 *   GET    /v1/library/:id          → { item: LibraryItem, text?: string }   (?text=1 includes the extracted text)
 *   DELETE /v1/library/:id          → { ok: true }
 */
import type { LibraryCreate } from '../../../../shared/protocol'
import { BrainError, type Route, type RouteContext } from '../../contracts'
import { getAttachment, newId } from '../../core/api'
import { publicSource } from '../util/exa'
import { youTubeId } from '../util/youtube'
import { ingestItem, type IngestCtx } from './ingest'
import { deleteItem, getItemRow, insertItem, itemChunks, listItems, markError, toItem } from './store'

const MAX_NOTE_BYTES = 2 * 1024 * 1024
/** if ingestion hasn't finished by then, the watchdog retries (DO eviction mid-ingest) */
export const WATCHDOG_MS = 10 * 60_000
export const MAX_ATTEMPTS = 2

const json = (body: unknown, status = 200) => Response.json(body, { status })
const error = (code: string, message: string, status: number) => json({ error: { code, message } }, status)

export function ingestCtxFrom(ctx: RouteContext): IngestCtx {
  return { env: ctx.env, reserveCost: ctx.reserveCost, chargeUsage: ctx.chargeUsage, db: ctx.db, files: ctx.files, models: ctx.models, settings: ctx.settings, now: ctx.now, signal: new AbortController().signal }
}

/** Starts (or restarts) ingestion in the background with a watchdog timer. */
export function startIngest(ctx: RouteContext, id: string): void {
  ctx.timers.set(`tools:library:${id}`, ctx.now().getTime() + WATCHDOG_MS)
  ctx.waitUntil(
    ingestItem(ingestCtxFrom(ctx), id).finally(() => {
      const row = getItemRow(ctx.db, id)
      if (!row || row.status !== 'processing') ctx.timers.clear(`tools:library:${id}`)
    }),
  )
}

/** Validates a LibraryCreate body and derives the initial title/kind/source. */
export function parseCreate(body: unknown, ctx: Pick<RouteContext, 'db'>): { req: LibraryCreate; title: string; kind: 'url' | 'youtube' | 'note' | 'text' | 'file' | 'pdf' | 'image'; source?: string; attachmentId?: string } {
  if (!body || typeof body !== 'object') throw new BrainError('bad_request', 'Body must be a LibraryCreate object', false, 400)
  const b = body as Record<string, unknown>
  const projectId = typeof b.projectId === 'string' && b.projectId ? b.projectId : undefined
  switch (b.kind) {
    case 'url':
    case 'youtube': {
      const parsed = publicSource(typeof b.url === 'string' ? b.url.trim() : '')
      const url = parsed.href
      const yt = youTubeId(url)
      if (b.kind === 'youtube' && !yt) throw new BrainError('bad_request', 'Not a YouTube video URL', false, 400)
      const kind = yt ? 'youtube' : 'url'
      return { req: { kind, url, projectId }, title: yt ? 'YouTube video' : `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}`.slice(0, 200), kind, source: url }
    }
    case 'note':
    case 'text': {
      const text = typeof b.text === 'string' ? b.text : ''
      const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim() : text.trim().split('\n')[0]?.slice(0, 80) || 'Note'
      if (!text.trim()) throw new BrainError('bad_request', '`text` is required', false, 400)
      if (new TextEncoder().encode(text).byteLength > MAX_NOTE_BYTES) throw new BrainError('bad_request', 'Text is larger than 2 MB; upload it as a file instead', false, 413)
      return { req: { kind: b.kind, title, text, projectId }, title, kind: b.kind }
    }
    case 'file': {
      const attachmentId = typeof b.attachmentId === 'string' ? b.attachmentId : ''
      const att = attachmentId ? getAttachment(ctx.db, attachmentId) : undefined
      if (!att) throw new BrainError('not_found', `Attachment ${attachmentId || '(missing)'} not found`, false, 404)
      const kind = att.kind === 'pdf' ? 'pdf' : att.kind === 'image' ? 'image' : 'file'
      return { req: { kind: 'file', attachmentId, projectId }, title: att.name, kind, source: att.name, attachmentId }
    }
    default:
      throw new BrainError('bad_request', 'kind must be url, youtube, note, text or file', false, 400)
  }
}

export const libraryRoutes: Route[] = [
  {
    method: 'GET',
    path: '/v1/library',
    handler: (req, _params, ctx) => {
      const projectId = new URL(req.url).searchParams.get('projectId') || undefined
      return json({ items: listItems(ctx.db, projectId) })
    },
  },
  {
    method: 'POST',
    path: '/v1/library',
    handler: async (req, _params, ctx) => {
      let body: unknown
      try {
        body = await req.json()
      } catch {
        return error('bad_request', 'Body must be JSON', 400)
      }
      try {
        const p = parseCreate(body, ctx)
        const item = insertItem(ctx.db, {
          id: newId(),
          title: p.title,
          kind: p.kind,
          source: p.source,
          projectId: p.req.projectId,
          attachmentId: p.attachmentId,
          request: p.req,
          now: ctx.now().getTime(),
        })
        startIngest(ctx, item.id)
        return json(item, 201)
      } catch (e) {
        if (e instanceof BrainError) return error(e.code, e.message, e.status)
        throw e
      }
    },
  },
  {
    method: 'GET',
    path: '/v1/library/:id',
    handler: (req, params, ctx) => {
      const row = getItemRow(ctx.db, params.id ?? '')
      if (!row) return error('not_found', 'Library item not found', 404)
      const withText = new URL(req.url).searchParams.get('text') === '1'
      return json({ item: toItem(row), ...(withText ? { text: itemChunks(ctx.db, row.id).map((c) => c.text).join('\n\n') } : {}) })
    },
  },
  {
    method: 'DELETE',
    path: '/v1/library/:id',
    handler: (_req, params, ctx) => {
      const id = params.id ?? ''
      if (!deleteItem(ctx.db, id)) return error('not_found', 'Library item not found', 404)
      ctx.timers.clear(`tools:library:${id}`)
      return json({ ok: true })
    },
  },
]

/** Watchdog: an item still "processing" after WATCHDOG_MS was cut off (eviction/deploy) → retry once, then give up. */
export async function onLibraryTimer(key: string, ctx: RouteContext): Promise<void> {
  const id = key.replace(/^library:/, '')
  const row = getItemRow(ctx.db, id)
  if (!row || row.status !== 'processing') return
  if (row.attempts >= MAX_ATTEMPTS) {
    markError(ctx.db, id, 'Processing was interrupted twice; delete and add it again.', ctx.now().getTime())
    return
  }
  startIngest(ctx, id)
}
