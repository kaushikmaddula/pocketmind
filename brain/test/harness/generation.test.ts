import { afterEach, describe, expect, it, vi } from 'vitest'
import { agents } from '../../src/agents'
import { GENERATION_MODEL } from '../../src/core/generation'
import { OpenRouterClient } from '../../src/core/models'
import { coreMigrations } from '../../src/core/schema'
import { loadSettings, patchSettings } from '../../src/core/settings'
import { runMigrations, SqlKv } from '../../src/core/storage'
import { sqliteDb } from '../tools/helpers'

const request = { model: GENERATION_MODEL, feature: 'chat', messages: [] }
const retired = 'retired/model'
const catalog = () => Response.json({ data: [{ id: retired }, { id: GENERATION_MODEL, supported_parameters: ['tools'] }] })

afterEach(() => vi.restoreAllMocks())

describe('single model upgrades', () => {
  it.each(['off', 'on', 'auto'] as const)('migrates a saved %s preference without rewriting message history', (webSearchDefault) => {
    const db = sqliteDb()
    const kv = new SqlKv(db, 'core')
    const groups = [{ name: 'core', migrations: coreMigrations }, agents]
    const upgrade = coreMigrations.findIndex(sql => sql.startsWith('UPDATE conversations SET model'))
    expect(upgrade).toBeGreaterThan(0)
    // Set up the pre-upgrade database first.
    runMigrations(db, [
      { name: 'core', migrations: coreMigrations.slice(0, upgrade) },
      { name: 'agents', migrations: agents.migrations.slice(0, -1) },
    ])
    const overrides = { routing: { chat: retired }, helperModel: retired, criticModel: retired, webSearchDefault, locale: 'en-GB' }
    kv.put('settings', overrides)
    db.run("INSERT INTO assistants(id, name, emoji, instructions, model, created_at, updated_at) VALUES ('a', 'Name', '', '', ?, 1, 1)", retired)
    db.run("INSERT INTO conversations(id, title, model, created_at, updated_at) VALUES ('c', 'Title', ?, 1, 1)", retired)
    db.run("INSERT INTO messages(id, conversation_id, role, text, model, status, created_at, updated_at) VALUES ('m','c','assistant','old',?,'complete',1,1)", retired)
    expect(runMigrations(db, groups)).toHaveLength(coreMigrations.length - upgrade + 1)
    expect(runMigrations(db, groups)).toEqual([])
    expect(db.one("SELECT model FROM assistants WHERE id = 'a'")).toEqual({ model: GENERATION_MODEL })
    expect(db.one("SELECT model FROM conversations WHERE id = 'c'")).toEqual({ model: GENERATION_MODEL })
    expect(db.one("SELECT model FROM messages WHERE id = 'm'")).toEqual({ model: retired })
    const expected = { locale: 'en-GB', webSearchDefault: webSearchDefault === 'off' ? 'off' : 'on' }
    expect(kv.get('settings')).toEqual(expected)
    // A stale settings backup or an old app PATCH must not re-enable other models.
    kv.put('settings', overrides)
    for (const settings of [loadSettings(kv, []), patchSettings(kv, [], overrides)]) {
      expect(settings).toMatchObject({ ...expected, criticModel: GENERATION_MODEL, helperModel: GENERATION_MODEL })
      expect([...new Set(Object.values(settings.routing))]).toEqual([GENERATION_MODEL])
    }
    expect(JSON.stringify(kv.get('settings'))).not.toContain(retired)
  })

  it('surfaces only DeepSeek and never sends model fallbacks, including on a stale catalog', async () => {
    expect(GENERATION_MODEL).toBe('deepseek/deepseek-v4.1-flash-1214')
    const db = sqliteDb()
    runMigrations(db, [{ name: 'core', migrations: coreMigrations }])
    const kv = new SqlKv(db, 'core')
    kv.put('catalog', { at: Date.now(), models: [{ id: retired }] })
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => catalog())
    const client = new OpenRouterClient({ apiKey: 'fake', kv })
    expect((await client.catalog()).map((m) => m.id)).toEqual([GENERATION_MODEL])
    expect(await client.getModel(retired)).toBeUndefined()
    const body = await client.buildBody({ ...request, fallbacks: [retired] })
    expect(body.model).toBe(GENERATION_MODEL)
    expect(body.models).toBeUndefined()
    expect(body.plugins).toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('fails closed before network calls for an unexpected internal model, raw PDF, or provider plugin', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected call'))
    const client = new OpenRouterClient({ apiKey: 'fake' })
    await expect(client.complete({ ...request, model: retired })).rejects.toMatchObject({ code: 'model_unavailable' })
    await expect(client.buildBody({ ...request, plugins: [{ id: 'file-parser' }] })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(client.buildBody({ ...request, messages: [
      { role: 'user', content: [{ type: 'file', file: { filename: 'scan.pdf', file_data: 'data:application/pdf;base64,AAAA' } }] },
    ] })).rejects.toMatchObject({ code: 'bad_request' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('stops a mismatched provider response before streaming its content', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => catalog())
    const client = new OpenRouterClient({ apiKey: 'fake' })
    await client.catalog()
    const chunk = { model: retired, choices: [{ delta: { content: 'ignored' } }] }
    fetch.mockResolvedValueOnce(new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n'))
    await expect(client.stream(request)[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: 'model_unavailable', retryable: false })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the vector model unchanged for existing memory indexes', async () => {
    const run = vi.fn(async () => ({ data: [[1, 0]] }))
    const client = new OpenRouterClient({ apiKey: 'fake', ai: { run } as unknown as Ai })
    expect(await client.embed(['example'])).toEqual([new Float32Array([1, 0])])
    expect(run).toHaveBeenCalledWith('@cf/baai/bge-m3', { text: ['example'] })
  })
})
