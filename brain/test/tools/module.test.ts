import { describe, expect, it } from 'vitest'
import { ALL_TOOLS, tools } from '../../src/tools'
import { fakeCtx, sqliteDb } from './helpers'

const ARCHITECTURE_NAMES = [
  'web_search', 'web_fetch', 'run_code', 'search_chats', 'search_library', 'read_library_item', 'read_attachment',
  'create_artifact', 'update_artifact', 'weather', 'convert_currency', 'get_time',
]

describe('tools module', () => {
  it('registers supported tools without a separate image generator', () => {
    expect(ALL_TOOLS.map((t) => t.name).sort()).toEqual([...ARCHITECTURE_NAMES].sort())
    expect(tools.tools?.(fakeCtx()).length).toBe(ARCHITECTURE_NAMES.length)
  })

  it('every tool has a real description, an object schema, read risk and a step title', () => {
    for (const t of ALL_TOOLS) {
      expect(t.description.length, t.name).toBeGreaterThan(120)
      expect(t.parameters).toMatchObject({ type: 'object', additionalProperties: false })
      expect(t.risk, t.name).toBe('read')
      const title = t.title?.({ query: 'q', url: 'https://example.com/x', code: 'console.log(1)', prompt: 'a cat', kind: 'markdown', title: 'T', id: 'abc', from: 'USD', location: 'Hyderabad' })
      expect(title, t.name).toBeTruthy()
      const required = (t.parameters.required as string[] | undefined) ?? []
      for (const r of required) expect(Object.keys(t.parameters.properties as object), `${t.name}.${r}`).toContain(r)
    }
  })

  it('migrations are idempotent on SQLite (incl. FTS5)', () => {
    const db = sqliteDb()
    for (let i = 0; i < 2; i++) for (const m of tools.migrations) db.raw.exec(m)
    const names = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE name LIKE 'tools_%' ORDER BY name").map((r) => r.name)
    expect(names).toEqual(expect.arrayContaining(['tools_artifacts', 'tools_attachment_text', 'tools_fetch_cache', 'tools_library_chunks', 'tools_library_fts', 'tools_library_items']))
  })

  it('owns only /v1/library and /v1/artifacts routes', () => {
    for (const r of tools.routes) expect(r.path).toMatch(/^\/v1\/(library|artifacts)/)
  })
})
