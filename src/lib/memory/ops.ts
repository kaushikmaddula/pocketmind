import { looksSecret, memoryKey, normalizeMemoryText } from './text'

export interface MemoryOps {
  add: string[]
  update: { id: string; text: string }[]
  delete: string[]
}

export const MAX_ADDS_PER_TURN = 3

export function emptyOps(): MemoryOps {
  return { add: [], update: [], delete: [] }
}

export function hasOps(ops: MemoryOps): boolean {
  return ops.add.length > 0 || ops.update.length > 0 || ops.delete.length > 0
}

/** Pulls the outermost JSON object out of a model reply, tolerating code fences, think tags and chatter. */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[a-z]*/gi, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  const body = text.slice(start, end + 1)
  for (const candidate of [body, body.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      const value: unknown = JSON.parse(candidate)
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
      return null
    } catch {
      // try the repaired candidate next
    }
  }
  return null
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function field(value: unknown, name: string): string | null {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const v = (value as Record<string, unknown>)[name]
    if (typeof v === 'string') return v
  }
  return null
}

function sanitize(text: string | null): string | null {
  if (!text) return null
  const clean = normalizeMemoryText(text)
  if (clean.length < 2 || looksSecret(clean)) return null
  return clean
}

/**
 * Parses `{"add":[…],"update":[{id,text}],"delete":[…]}` from a helper reply.
 * Drops malformed entries, unknown ids, secret-looking text and duplicate adds; delete wins over update.
 */
export function parseMemoryOps(raw: string, knownIds: ReadonlySet<string>, maxAdds = MAX_ADDS_PER_TURN): MemoryOps {
  const ops = emptyOps()
  const obj = extractJsonObject(raw)
  if (!obj) return ops

  const deleted = new Set<string>()
  for (const item of list(obj.delete)) {
    const id = field(item, 'id')?.trim()
    if (id && knownIds.has(id)) deleted.add(id)
  }
  ops.delete = [...deleted]

  const updated = new Set<string>()
  for (const item of list(obj.update)) {
    if (!item || typeof item !== 'object') continue
    const id = field((item as Record<string, unknown>).id, 'id')?.trim()
    const text = sanitize(field(item, 'text'))
    if (!id || !text || !knownIds.has(id) || deleted.has(id) || updated.has(id)) continue
    updated.add(id)
    ops.update.push({ id, text })
  }

  const seen = new Set<string>()
  for (const item of list(obj.add)) {
    if (ops.add.length >= maxAdds) break
    const text = sanitize(field(item, 'text'))
    if (!text) continue
    const key = memoryKey(text)
    if (seen.has(key)) continue
    seen.add(key)
    ops.add.push(text)
  }
  return ops
}
