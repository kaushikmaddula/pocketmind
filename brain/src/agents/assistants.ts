/** Assistants (personas with tools) and projects: storage, built-in seeding, CRUD routes, v1 import. */
import type { Assistant, Effort, ImportResult, Project } from '../../../shared/protocol'
import type { Db, Route, RouteContext, SqlValue } from '../contracts'
import { newId } from '../core/api'
import { BUILT_IN_ASSISTANTS, BUILT_IN_IDS, BUILT_IN_PREFIX, type BuiltInDef } from './builtins'
import { badRequest, bool, handle, json, notFound, oneOf, readJson, str, strList } from './lib/http'

export const ASSISTANT_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS assistants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL,
    description TEXT,
    instructions TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'auto',
    effort TEXT,
    tools TEXT NOT NULL DEFAULT '[]',
    memory INTEGER NOT NULL DEFAULT 1,
    built_in INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    emoji TEXT,
    instructions TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
]

const EFFORTS: readonly Effort[] = ['auto', 'quick', 'balanced', 'deep']

type Row = Record<string, SqlValue>

function rowToAssistant(r: Row): Assistant {
  return {
    id: String(r.id),
    name: String(r.name),
    emoji: String(r.emoji),
    description: r.description == null ? undefined : String(r.description),
    instructions: String(r.instructions),
    model: String(r.model ?? 'auto'),
    effort: r.effort == null ? undefined : (String(r.effort) as Effort),
    tools: parseList(r.tools),
    memory: Number(r.memory) === 1,
    builtIn: Number(r.built_in) === 1 || undefined,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }
}

function rowToProject(r: Row): Project {
  return {
    id: String(r.id),
    name: String(r.name),
    emoji: r.emoji == null ? undefined : String(r.emoji),
    instructions: r.instructions == null ? undefined : String(r.instructions),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }
}

function parseList(v: SqlValue | undefined): string[] {
  if (typeof v !== 'string') return []
  try {
    const x = JSON.parse(v) as unknown
    return Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

function sameBuiltIn(row: Row, def: BuiltInDef): boolean {
  return (
    row.name === def.name &&
    row.emoji === def.emoji &&
    (row.description ?? undefined) === def.description &&
    row.instructions === def.instructions &&
    row.tools === JSON.stringify(def.tools)
  )
}

let seededFor: Db | undefined

/**
 * Inserts missing built-ins and refreshes their content when the definitions change (matched by id).
 * Owner choices on a built-in (model, effort, memory) survive. Retired built-ins are removed.
 */
export function ensureBuiltIns(db: Db, now = Date.now()): void {
  if (seededFor === db) return
  db.tx(() => {
    const rows = new Map(db.all<Row>(`SELECT * FROM assistants WHERE built_in = 1`).map((r) => [String(r.id), r]))
    for (const def of BUILT_IN_ASSISTANTS) {
      const row = rows.get(def.id)
      rows.delete(def.id)
      if (!row) {
        db.run(
          `INSERT INTO assistants (id, name, emoji, description, instructions, model, effort, tools, memory, built_in, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'auto', ?, ?, ?, 1, ?, ?)`,
          def.id,
          def.name,
          def.emoji,
          def.description ?? null,
          def.instructions,
          def.effort ?? null,
          JSON.stringify(def.tools),
          def.memory ? 1 : 0,
          now,
          now,
        )
      } else if (!sameBuiltIn(row, def)) {
        db.run(
          `UPDATE assistants SET name = ?, emoji = ?, description = ?, instructions = ?, tools = ?, updated_at = ? WHERE id = ?`,
          def.name,
          def.emoji,
          def.description ?? null,
          def.instructions,
          JSON.stringify(def.tools),
          now,
          def.id,
        )
      }
    }
    for (const id of rows.keys()) db.run(`DELETE FROM assistants WHERE id = ?`, id)
  })
  seededFor = db
}

/** Public lookup (also used by the harness for assistant instructions). */
export function getAssistant(db: Db, id: string): Assistant | undefined {
  ensureBuiltIns(db)
  const r = db.one<Row>(`SELECT * FROM assistants WHERE id = ?`, id)
  return r ? rowToAssistant(r) : undefined
}

export function listAssistants(db: Db): Assistant[] {
  ensureBuiltIns(db)
  return db.all<Row>(`SELECT * FROM assistants ORDER BY built_in DESC, created_at ASC`).map(rowToAssistant)
}

export function getProject(db: Db, id: string): Project | undefined {
  const r = db.one<Row>(`SELECT * FROM projects WHERE id = ?`, id)
  return r ? rowToProject(r) : undefined
}

export function listProjects(db: Db): Project[] {
  return db.all<Row>(`SELECT * FROM projects ORDER BY updated_at DESC`).map(rowToProject)
}

function readAssistantFields(body: Record<string, unknown>, creating: boolean) {
  return {
    name: str(body, 'name', { required: creating, max: 80 }),
    emoji: str(body, 'emoji', { max: 16 }),
    description: str(body, 'description', { max: 300 }),
    instructions: str(body, 'instructions', { required: creating, max: 20_000 }),
    model: str(body, 'model', { max: 200 }),
    effort: oneOf(body, 'effort', EFFORTS),
    tools: strList(body, 'tools', 60),
    memory: bool(body, 'memory'),
  }
}

export function createAssistant(db: Db, body: Record<string, unknown>, now: number): Assistant {
  const f = readAssistantFields(body, true)
  const id = newId()
  db.run(
    `INSERT INTO assistants (id, name, emoji, description, instructions, model, effort, tools, memory, built_in, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    id,
    f.name ?? '',
    f.emoji ?? '🤖',
    f.description ?? null,
    f.instructions ?? '',
    f.model ?? 'auto',
    f.effort ?? null,
    JSON.stringify(f.tools ?? []),
    f.memory === false ? 0 : 1,
    now,
    now,
  )
  return getAssistant(db, id) as Assistant
}

export function patchAssistant(db: Db, id: string, body: Record<string, unknown>, now: number): Assistant {
  const current = getAssistant(db, id)
  if (!current) throw notFound('Assistant')
  const f = readAssistantFields(body, false)
  if (current.builtIn && (f.name !== undefined || f.emoji !== undefined || f.instructions !== undefined || f.description !== undefined)) {
    throw badRequest('Built-in assistants keep their name and instructions. Change model, effort, tools or memory, or create your own.')
  }
  const sets: string[] = []
  const vals: SqlValue[] = []
  const set = (col: string, v: SqlValue) => {
    sets.push(`${col} = ?`)
    vals.push(v)
  }
  if (f.name !== undefined) set('name', f.name)
  if (f.emoji !== undefined) set('emoji', f.emoji)
  if (f.description !== undefined) set('description', f.description)
  if (f.instructions !== undefined) set('instructions', f.instructions)
  if (f.model !== undefined) set('model', f.model)
  if (f.effort !== undefined) set('effort', f.effort)
  if (f.tools !== undefined) set('tools', JSON.stringify(f.tools))
  if (f.memory !== undefined) set('memory', f.memory ? 1 : 0)
  if (sets.length) {
    set('updated_at', now)
    db.run(`UPDATE assistants SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
  }
  return getAssistant(db, id) as Assistant
}

// ───────────── v1 import ─────────────

interface V1Assistant {
  id?: unknown
  name?: unknown
  emoji?: unknown
  instructions?: unknown
  modelKey?: unknown
  memoryEnabled?: unknown
  webSearch?: unknown
  builtIn?: unknown
  createdAt?: unknown
  updatedAt?: unknown
}

/** v1 model keys are "provider:modelId"; the Brain speaks OpenRouter ids. */
export function v1ModelToOpenRouter(modelKey: unknown): string {
  if (typeof modelKey !== 'string' || !modelKey.includes(':')) return 'auto'
  const i = modelKey.indexOf(':')
  const provider = modelKey.slice(0, i)
  const id = modelKey.slice(i + 1)
  if (!id) return 'auto'
  if (provider === 'openrouter') return id
  if (provider === 'openai') return `openai/${id}`
  if (provider === 'xai') return `x-ai/${id}`
  if (provider === 'anthropic') return `anthropic/${id}`
  if (provider === 'google') return `google/${id}`
  return 'auto'
}

/** Imports the owner's own v1 assistants (built-ins ship with the Brain). Re-importing updates by id. */
export function importV1Assistants(db: Db, backup: unknown, now: number): number {
  const list = (backup as { assistants?: unknown } | null)?.assistants
  if (!Array.isArray(list)) return 0
  let count = 0
  db.tx(() => {
    for (const raw of list as V1Assistant[]) {
      if (!raw || typeof raw !== 'object') continue
      const id = typeof raw.id === 'string' && raw.id ? raw.id : newId()
      if (raw.builtIn || id.startsWith(BUILT_IN_PREFIX) || BUILT_IN_IDS.has(id)) continue
      if (typeof raw.name !== 'string' || typeof raw.instructions !== 'string') continue
      const tools = raw.webSearch ? ['web_search', 'web_fetch'] : []
      const created = typeof raw.createdAt === 'number' ? raw.createdAt : now
      const updated = typeof raw.updatedAt === 'number' ? raw.updatedAt : now
      db.run(
        `INSERT INTO assistants (id, name, emoji, description, instructions, model, effort, tools, memory, built_in, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, NULL, ?, ?, 0, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, emoji = excluded.emoji, instructions = excluded.instructions,
           model = excluded.model, tools = excluded.tools, memory = excluded.memory, updated_at = excluded.updated_at`,
        id,
        raw.name.slice(0, 80),
        typeof raw.emoji === 'string' && raw.emoji ? raw.emoji.slice(0, 16) : '🤖',
        raw.instructions.slice(0, 20_000),
        v1ModelToOpenRouter(raw.modelKey),
        JSON.stringify(tools),
        raw.memoryEnabled === false ? 0 : 1,
        created,
        updated,
      )
      count++
    }
  })
  return count
}

export async function onImportAssistants(backup: unknown, ctx: RouteContext): Promise<Partial<ImportResult>> {
  ensureBuiltIns(ctx.db)
  return { assistants: importV1Assistants(ctx.db, backup, ctx.now().getTime()) }
}

// ───────────── routes ─────────────

export const assistantRoutes: Route[] = [
  {
    method: 'GET',
    path: '/v1/assistants',
    handler: handle((_req, _p, ctx) => json({ assistants: listAssistants(ctx.db) })),
  },
  {
    method: 'POST',
    path: '/v1/assistants',
    handler: handle(async (req, _p, ctx) => json(createAssistant(ctx.db, await readJson(req), ctx.now().getTime()), 201)),
  },
  {
    method: 'GET',
    path: '/v1/assistants/:id',
    handler: handle((_req, p, ctx) => {
      const a = getAssistant(ctx.db, p.id ?? '')
      if (!a) throw notFound('Assistant')
      return json(a)
    }),
  },
  {
    method: 'PATCH',
    path: '/v1/assistants/:id',
    handler: handle(async (req, p, ctx) => json(patchAssistant(ctx.db, p.id ?? '', await readJson(req), ctx.now().getTime()))),
  },
  {
    method: 'DELETE',
    path: '/v1/assistants/:id',
    handler: handle((_req, p, ctx) => {
      const a = getAssistant(ctx.db, p.id ?? '')
      if (!a) throw notFound('Assistant')
      if (a.builtIn) throw badRequest('Built-in assistants cannot be deleted')
      ctx.db.run(`DELETE FROM assistants WHERE id = ?`, a.id)
      return json({ ok: true })
    }),
  },
  {
    method: 'GET',
    path: '/v1/projects',
    handler: handle((_req, _p, ctx) => json({ projects: listProjects(ctx.db) })),
  },
  {
    method: 'POST',
    path: '/v1/projects',
    handler: handle(async (req, _p, ctx) => {
      const body = await readJson(req)
      const name = str(body, 'name', { required: true, max: 80 }) as string
      const emoji = str(body, 'emoji', { max: 16 })
      const instructions = str(body, 'instructions', { max: 20_000 })
      const now = ctx.now().getTime()
      const id = newId()
      ctx.db.run(
        `INSERT INTO projects (id, name, emoji, instructions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        name,
        emoji ?? null,
        instructions ?? null,
        now,
        now,
      )
      return json(getProject(ctx.db, id), 201)
    }),
  },
  {
    method: 'GET',
    path: '/v1/projects/:id',
    handler: handle((_req, p, ctx) => {
      const project = getProject(ctx.db, p.id ?? '')
      if (!project) throw notFound('Project')
      return json(project)
    }),
  },
  {
    method: 'PATCH',
    path: '/v1/projects/:id',
    handler: handle(async (req, p, ctx) => {
      const project = getProject(ctx.db, p.id ?? '')
      if (!project) throw notFound('Project')
      const body = await readJson(req)
      const name = str(body, 'name', { max: 80 })
      const emoji = body.emoji === null ? null : str(body, 'emoji', { max: 16 })
      const instructions = body.instructions === null ? null : str(body, 'instructions', { max: 20_000 })
      ctx.db.run(
        `UPDATE projects SET name = ?, emoji = ?, instructions = ?, updated_at = ? WHERE id = ?`,
        name ?? project.name,
        emoji === undefined ? (project.emoji ?? null) : emoji,
        instructions === undefined ? (project.instructions ?? null) : instructions,
        ctx.now().getTime(),
        project.id,
      )
      return json(getProject(ctx.db, project.id))
    }),
  },
  {
    method: 'DELETE',
    path: '/v1/projects/:id',
    handler: handle((_req, p, ctx) => {
      const { rowsWritten } = ctx.db.run(`DELETE FROM projects WHERE id = ?`, p.id ?? '')
      if (!rowsWritten) throw notFound('Project')
      return json({ ok: true })
    }),
  },
]
