import { afterEach, describe, expect, it, vi } from 'vitest'
import { ALL_TOOLS, tools } from '../../src/tools'
import { generateImage } from '../../src/tools/generate-image'
import { usageCost } from '../../src/tools/util/openrouter'
import { toBase64 } from '../../src/tools/util/text'
import { fakeCtx, fakeFetch, sqliteDb } from './helpers'

vi.mock('../../src/core/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/api')>()),
  getAttachment: () => undefined,
  // core's saveAttachment = files.put + an attachments row; the row isn't needed here
  saveAttachment: async (ctx: { files: { put: (b: ArrayBuffer, m: { mime: string; name: string }) => Promise<{ id: string; size: number }> } }, bytes: Uint8Array, mime: string, name: string) => {
    const { id, size } = await ctx.files.put(bytes.slice().buffer as ArrayBuffer, { mime, name })
    return { id, kind: 'image', name, mime, size, url: `/v1/attachments/${id}` }
  },
}))

afterEach(() => vi.unstubAllGlobals())

const ARCHITECTURE_NAMES = [
  'web_search', 'web_fetch', 'run_code', 'search_chats', 'search_library', 'read_library_item', 'read_attachment',
  'generate_image', 'create_artifact', 'update_artifact', 'weather', 'convert_currency', 'get_time',
]

describe('tools module', () => {
  it('exports exactly the tool names from docs/ARCHITECTURE-v2.md', () => {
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

describe('usageCost', () => {
  it('adds upstream cost for BYOK calls (OpenRouter reports cost 0 there)', () => {
    expect(usageCost({ cost: 0, is_byok: true, cost_details: { upstream_inference_cost: 0.0391 } })).toBeCloseTo(0.0391)
    expect(usageCost({ cost: 0.007, is_byok: true, cost_details: { upstream_inference_cost: 0.000128 } })).toBeCloseTo(0.007128)
    expect(usageCost({ cost: 0.002, cost_details: { upstream_inference_cost: 0.002 } })).toBe(0.002)
  })
})

describe('generate_image', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  it('stores generated images and returns their ids', async () => {
    const f = fakeFetch([
      [
        'openrouter.ai',
        (_u, init) => {
          const body = JSON.parse(String(init.body))
          expect(body.modalities).toEqual(['image', 'text'])
          expect(body.image_config).toEqual({ aspect_ratio: '9:16' })
          return Response.json({
            model: body.model,
            choices: [{ message: { content: 'Here you go', images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${toBase64(png)}` } }] } }],
            usage: { prompt_tokens: 10, completion_tokens: 1290, cost: 0.039 },
          })
        },
      ],
    ])
    vi.stubGlobal('fetch', f)
    const ctx = fakeCtx()
    const res = await generateImage.run({ prompt: 'A Diwali poster with diyas', aspectRatio: '9:16' }, ctx)
    expect(res.imageIds?.length).toBe(1)
    const stored = ctx.files.store.get(res.imageIds?.[0] ?? '')
    expect(stored?.mime).toBe('image/png')
    expect(stored?.name).toBe('a-diwali-poster-with-diyas.png')
    expect(Array.from(stored?.bytes ?? [])).toEqual(Array.from(png))
    expect(ctx.charges[0]).toMatchObject({ feature: 'generate_image', costUsd: 0.039 })
  })

  it('sends existing images for edits', async () => {
    let sent = ''
    vi.stubGlobal(
      'fetch',
      fakeFetch([
        [
          'openrouter.ai',
          (_u, init) => {
            sent = String(init.body)
            return Response.json({ choices: [{ message: { images: [{ image_url: { url: `data:image/png;base64,${toBase64(png)}` } }] } }] })
          },
        ],
      ]),
    )
    const ctx = fakeCtx()
    const { id } = await ctx.files.put(png.buffer as ArrayBuffer, { mime: 'image/png', name: 'me.png' })
    const res = await generateImage.run({ prompt: 'remove the background', imageIds: [id] }, ctx)
    expect(res.content).toMatch(/^Edited 1 image/)
    expect(sent).toContain('Edit the attached image(s): remove the background')
    expect(sent).toContain('data:image/png;base64,')
  })

  it('explains refusals', async () => {
    vi.stubGlobal('fetch', fakeFetch([['openrouter.ai', () => Response.json({ choices: [{ message: { content: 'I cannot create that.' } }] })]]))
    const res = await generateImage.run({ prompt: 'x' }, fakeCtx())
    expect(res.isError).toBe(true)
    expect(res.content).toContain('I cannot create that.')
  })
})
