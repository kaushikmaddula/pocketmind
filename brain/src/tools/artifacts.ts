/**
 * Artifacts: documents, code, tables, diagrams and charts the app renders next to the answer. Every edit is a new
 * version (id stays the same), so the owner can step back through revisions. Stored in this module's own table.
 */
import { BrainError, type Db, type Route, type Tool } from '../contracts'
import type { Artifact, ArtifactKind } from '../../../shared/protocol'
import { newId } from '../core/api'
import { oneLine, str } from './util/text'

export const ARTIFACT_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS tools_artifacts (
    id TEXT NOT NULL,
    version INTEGER NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT,
    url TEXT,
    language TEXT,
    conversation_id TEXT,
    run_id TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (id, version)
  )`,
  `CREATE INDEX IF NOT EXISTS tools_artifacts_conv ON tools_artifacts (conversation_id, created_at)`,
]

const TEXT_KINDS = ['html', 'markdown', 'code', 'csv', 'json', 'svg', 'mermaid', 'chart'] as const
type TextKind = (typeof TEXT_KINDS)[number]
const MAX_CONTENT = 300_000

interface Row {
  id: string
  version: number
  kind: string
  title: string
  content: string | null
  url: string | null
  language: string | null
  created_at: number
}

const toArtifact = (r: Row): Artifact => ({
  id: r.id,
  kind: r.kind as ArtifactKind,
  title: r.title,
  content: r.content ?? undefined,
  url: r.url ?? undefined,
  language: r.language ?? undefined,
  createdAt: r.created_at,
  version: r.version,
})

export function getArtifact(db: Db, id: string, version?: number): Artifact | undefined {
  const row = version
    ? db.one<Row>('SELECT * FROM tools_artifacts WHERE id = ? AND version = ?', id, version)
    : db.one<Row>('SELECT * FROM tools_artifacts WHERE id = ? ORDER BY version DESC LIMIT 1', id)
  return row ? toArtifact(row) : undefined
}

/** Strips scripts and event handlers from SVG (the app shows SVG inline, not in a sandbox). */
export function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href\s*=\s*["'])\s*javascript:[^"']*/gi, '$1#')
}

/** Checks content matches its kind; returns normalised content or throws a message the model can act on. */
export function validateArtifact(kind: TextKind, content: string): string {
  if (!content.trim()) throw new BrainError('bad_request', 'Artifact content is empty.', false, 400)
  if (content.length > MAX_CONTENT) throw new BrainError('bad_request', `Artifact is too large (${content.length} chars; max ${MAX_CONTENT}).`, false, 400)
  switch (kind) {
    case 'json':
      try {
        return JSON.stringify(JSON.parse(content), null, 2)
      } catch (e) {
        throw new BrainError('bad_request', `Invalid JSON: ${(e as Error).message}`, false, 400)
      }
    case 'chart': {
      let spec: { type?: string; series?: { name?: string; data?: unknown[] }[] }
      try {
        spec = JSON.parse(content)
      } catch (e) {
        throw new BrainError('bad_request', `Chart spec must be JSON: ${(e as Error).message}`, false, 400)
      }
      if (!Array.isArray(spec.series) || !spec.series.every((s) => Array.isArray(s?.data))) {
        throw new BrainError('bad_request', 'Chart spec needs "series": [{ "name": "...", "data": [{ "x": ..., "y": ... }] }]', false, 400)
      }
      if (spec.type && !['bar', 'line', 'area', 'pie', 'scatter'].includes(spec.type)) {
        throw new BrainError('bad_request', `Chart type must be bar, line, area, pie or scatter (got ${spec.type}).`, false, 400)
      }
      return JSON.stringify({ type: 'bar', ...spec })
    }
    case 'svg':
      if (!/<svg[\s>]/i.test(content)) throw new BrainError('bad_request', 'SVG content must contain an <svg> element.', false, 400)
      return sanitizeSvg(content)
    default:
      return content
  }
}

export function saveArtifact(
  db: Db,
  a: { id?: string; kind: ArtifactKind; title: string; content?: string; url?: string; language?: string; conversationId?: string; runId?: string },
  now = Date.now(),
): Artifact {
  const id = a.id ?? newId()
  const prev = db.one<{ v: number | null }>('SELECT MAX(version) AS v FROM tools_artifacts WHERE id = ?', id)
  const version = (prev?.v ?? 0) + 1
  db.run(
    'INSERT INTO tools_artifacts (id, version, kind, title, content, url, language, conversation_id, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    version,
    a.kind,
    a.title.slice(0, 200),
    a.content ?? null,
    a.url ?? null,
    a.language ?? null,
    a.conversationId ?? null,
    a.runId ?? null,
    now,
  )
  return { id, kind: a.kind, title: a.title.slice(0, 200), content: a.content, url: a.url, language: a.language, createdAt: now, version }
}

/** Applies find/replace edits; each `find` must match exactly once so edits can't land in the wrong place. */
export function applyEdits(content: string, edits: { find: string; replace: string }[]): string {
  let out = content
  for (const [i, e] of edits.entries()) {
    if (!e.find) throw new BrainError('bad_request', `Edit ${i + 1}: "find" is empty.`, false, 400)
    const first = out.indexOf(e.find)
    if (first < 0) throw new BrainError('bad_request', `Edit ${i + 1}: text not found: "${oneLine(e.find, 80)}". Use the exact current text, or send the full new content.`, false, 400)
    if (out.indexOf(e.find, first + 1) >= 0) throw new BrainError('bad_request', `Edit ${i + 1}: "${oneLine(e.find, 80)}" appears more than once; include more surrounding text.`, false, 400)
    out = out.slice(0, first) + e.replace + out.slice(first + e.find.length)
  }
  return out
}

const KIND_HELP =
  'html (a full page or app; runs in a sandboxed web view), markdown (documents, notes, plans), code (any language; set `language`), ' +
  'csv (tables to download/open in Sheets), json, svg (vector graphics), mermaid (flowcharts, sequence/gantt diagrams), ' +
  'chart (JSON: {"type":"bar|line|area|pie|scatter","title":"…","x":{"label":"…"},"y":{"label":"…","unit":"₹"},"series":[{"name":"…","data":[{"x":"Jan","y":120}]}]})'

export const createArtifact: Tool = {
  name: 'create_artifact',
  description:
    'Create a standalone piece of content the owner can view, copy, download or keep editing, shown beside your ' +
    'reply: documents, letters, code files, tables, diagrams, charts, mini web apps. Use it for anything longer than ' +
    'a short answer that the owner will reuse (more than ~20 lines of code, a full document, a table of data). ' +
    `Kinds: ${KIND_HELP}. After creating it, refer to it briefly instead of repeating its content.`,
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: [...TEXT_KINDS] },
      title: { type: 'string', description: 'Short title, e.g. "Trip budget — Goa, Dec 2026".' },
      content: { type: 'string', description: 'The full content in the format of `kind`.' },
      language: { type: 'string', description: 'For kind=code: the language, e.g. "typescript", "python", "sql".' },
    },
    required: ['kind', 'title', 'content'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Creating ${str(args.kind) || 'an artifact'}: ${oneLine(str(args.title), 60)}`,
  async run(args, ctx) {
    const kind = str(args.kind) as TextKind
    if (!TEXT_KINDS.includes(kind)) return { content: `Error: kind must be one of ${TEXT_KINDS.join(', ')}.`, isError: true }
    const title = str(args.title) || 'Untitled'
    let content: string
    try {
      content = validateArtifact(kind, typeof args.content === 'string' ? args.content : JSON.stringify(args.content ?? ''))
    } catch (e) {
      return { content: `Error: ${(e as Error).message}`, isError: true }
    }
    const artifact = saveArtifact(ctx.db, { kind, title, content, language: str(args.language) || undefined, conversationId: ctx.conversationId, runId: ctx.runId }, ctx.now().getTime())
    return {
      content: `Created artifact id=${artifact.id} (${kind}, version 1, ${content.length} chars): "${title}". The owner can see it now; mention it briefly rather than repeating it. To change it later call update_artifact with this id.`,
      artifacts: [artifact],
      display: `Created ${kind} **${title}**`,
    }
  },
}

export const updateArtifact: Tool = {
  name: 'update_artifact',
  description:
    'Revise an artifact made earlier (same id, new version). For small changes send `edits` (exact find → replace ' +
    'pairs; each find must match the current text exactly once). For big rewrites send the full new `content`.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Artifact id from create_artifact.' },
      content: { type: 'string', description: 'Full replacement content (omit when using edits).' },
      edits: {
        type: 'array',
        description: 'Targeted edits applied in order.',
        items: {
          type: 'object',
          properties: { find: { type: 'string' }, replace: { type: 'string' } },
          required: ['find', 'replace'],
          additionalProperties: false,
        },
      },
      title: { type: 'string', description: 'New title (optional).' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Updating artifact ${str(args.id)}`,
  async run(args, ctx) {
    const id = str(args.id)
    const current = id ? getArtifact(ctx.db, id) : undefined
    if (!current) return { content: `Error: no artifact with id "${id}".`, isError: true }
    if (!TEXT_KINDS.includes(current.kind as TextKind)) return { content: `Error: ${current.kind} artifacts can't be edited as text.`, isError: true }
    let next: string
    try {
      if (typeof args.content === 'string' && args.content.length) next = args.content
      else if (Array.isArray(args.edits) && args.edits.length) next = applyEdits(current.content ?? '', args.edits as { find: string; replace: string }[])
      else return { content: 'Error: send either `content` or `edits`.', isError: true }
      next = validateArtifact(current.kind as TextKind, next)
    } catch (e) {
      return { content: `Error: ${(e as Error).message}`, isError: true }
    }
    const artifact = saveArtifact(
      ctx.db,
      { id, kind: current.kind, title: str(args.title) || current.title, content: next, language: current.language, conversationId: ctx.conversationId, runId: ctx.runId },
      ctx.now().getTime(),
    )
    return {
      content: `Updated artifact id=${id} to version ${artifact.version} (${next.length} chars).`,
      artifacts: [artifact],
      display: `Updated **${artifact.title}** → v${artifact.version}`,
    }
  },
}

const json = (body: unknown, status = 200) => Response.json(body, { status })
const notFound = (what: string) => json({ error: { code: 'not_found', message: `${what} not found` } }, 404)

export const artifactRoutes: Route[] = [
  {
    method: 'GET',
    path: '/v1/artifacts/:id',
    handler: (req, params, ctx) => {
      const v = Number(new URL(req.url).searchParams.get('version') ?? '') || undefined
      const a = getArtifact(ctx.db, params.id ?? '', v)
      return a ? json(a) : notFound('Artifact')
    },
  },
  {
    method: 'GET',
    path: '/v1/artifacts/:id/versions',
    handler: (_req, params, ctx) => {
      const rows = ctx.db.all<{ version: number; title: string; created_at: number }>(
        'SELECT version, title, created_at FROM tools_artifacts WHERE id = ? ORDER BY version',
        params.id ?? '',
      )
      if (!rows.length) return notFound('Artifact')
      return json({ versions: rows.map((r) => ({ version: r.version, title: r.title, createdAt: r.created_at })) })
    },
  },
]
