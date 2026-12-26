import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, LibraryItem } from '../../../shared/protocol'
import { tools } from '../../src/tools'
import { needsTitle } from '../../src/tools/library/ingest'
import { libraryRoutes, onLibraryTimer } from '../../src/tools/library/routes'
import { insertItem, getItemRow } from '../../src/tools/library/store'
import { readLibraryItem, searchLibrary } from '../../src/tools/library/tools'
import { fakeCtx, fakeFetch, fakeModels, makePdf, routeCtx, type FakeCtx } from './helpers'

const attachments = new Map<string, Attachment>()
vi.mock('../../src/core/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/api')>()),
  getAttachment: (_db: unknown, id: string) => attachments.get(id),
}))

const route = (method: string, path: string) => {
  const r = libraryRoutes.find((x) => x.method === method && x.path === path)
  if (!r) throw new Error(`no route ${method} ${path}`)
  return r
}

let ctx: FakeCtx
let rc: ReturnType<typeof routeCtx>

async function post(body: unknown): Promise<{ status: number; json: LibraryItem & { error?: { code: string } } }> {
  const res = await route('POST', '/v1/library').handler(new Request('https://b/v1/library', { method: 'POST', body: JSON.stringify(body) }), {}, rc)
  return { status: res.status, json: await res.json() }
}
async function list(projectId?: string): Promise<LibraryItem[]> {
  const res = await route('GET', '/v1/library').handler(new Request(`https://b/v1/library${projectId ? `?projectId=${projectId}` : ''}`), {}, rc)
  return ((await res.json()) as { items: LibraryItem[] }).items
}

beforeEach(() => {
  ctx = fakeCtx({ models: fakeModels((req) => (req.feature === 'library' ? 'A short summary of the document.' : 'ok')) })
  rc = routeCtx(ctx)
  attachments.clear()
})
afterEach(() => vi.unstubAllGlobals())

const note = `# Car insurance notes

Policy number ICICI-12345. The own-damage deductible is ₹2,500 per claim.

Roadside assistance covers towing up to 50 km from the breakdown spot.

${'General notes about renewals and paperwork. '.repeat(40)}

The no-claim bonus is 25% after two claim-free years.`

describe('library routes + ingestion', () => {
  it('ingests a note in the background and lists it as ready', async () => {
    const { status, json } = await post({ kind: 'note', title: 'Car insurance', text: note, projectId: 'p1' })
    expect(status).toBe(201)
    expect(json.status).toBe('processing')
    await rc.flush()
    const [item] = await list('p1')
    expect(item).toMatchObject({ id: json.id, status: 'ready', title: 'Car insurance', summary: 'A short summary of the document.', projectId: 'p1' })
    expect(item?.chunkCount).toBeGreaterThan(1)
    expect(ctx.timerMap.has(`tools:library:${json.id}`)).toBe(false)
    expect(await list('other')).toEqual([])
  })

  it('ingests a PDF attachment with page numbers', async () => {
    const pdf = makePdf(['Premium schedule for 2026', 'Claims must be filed within 30 days of the incident', 'Exclusions: racing'])
    const { id } = await ctx.files.put(pdf.buffer as ArrayBuffer, { mime: 'application/pdf', name: 'policy.pdf' })
    attachments.set(id, { id, kind: 'pdf', name: 'policy.pdf', mime: 'application/pdf', size: pdf.byteLength, url: `/v1/attachments/${id}` })
    const { json } = await post({ kind: 'file', attachmentId: id })
    await rc.flush()
    const row = getItemRow(ctx.db, json.id)
    expect(row).toMatchObject({ status: 'ready', kind: 'pdf', chunk_count: 3 })
    const res = await readLibraryItem.run({ id: json.id, pages: '2' }, ctx)
    expect(res.content).toContain('--- Page 2 ---\nClaims must be filed within 30 days')
    expect(res.content).not.toContain('Premium schedule')
  })

  it('ingests a URL and keeps it as the citation source', async () => {
    vi.stubGlobal(
      'fetch',
      fakeFetch([['https://api.exa.ai/contents', () => Response.json({ results: [{ url: 'https://blog.example/sourdough', title: 'Sourdough guide', text: 'Feed the starter twice a day with equal flour and water. '.repeat(30) }] })]]),
    )
    const { json } = await post({ kind: 'url', url: 'https://blog.example/sourdough' })
    expect(json.title).toBe('blog.example/sourdough')
    await rc.flush()
    expect(ctx.charges).toContainEqual({ feature: 'web_fetch', model: 'exa/contents', costUsd: 0.001 })
    const [item] = await list()
    expect(item).toMatchObject({ status: 'ready', title: 'Sourdough guide', kind: 'url', source: 'https://blog.example/sourdough' })
    const s = await searchLibrary.run({ query: 'how often to feed the starter' }, ctx)
    expect(s.citations?.[0]?.url).toBe('https://blog.example/sourdough')
  })

  it('asks the summariser for a real title when the source only has a file name or id', async () => {
    expect(needsTitle('1706.03762')).toBe(true)
    expect(needsTitle('IMG_2041.pdf')).toBe(true)
    expect(needsTitle('Car insurance notes')).toBe(false)
    ctx.models.complete = fakeModels((req) => (JSON.stringify(req.messages).includes('First line') ? 'Title: "Attention Is All You Need"\n\nThe Transformer paper.' : 'x')).complete
    const { json } = await post({ kind: 'text', title: 'scan_0042', text: 'We propose the Transformer, based solely on attention.' })
    await rc.flush()
    expect(getItemRow(ctx.db, json.id)).toMatchObject({ title: 'Attention Is All You Need', summary: 'The Transformer paper.' })
  })

  it('marks failures as error with the reason', async () => {
    vi.stubGlobal('fetch', fakeFetch([['https://api.exa.ai/contents', () => Response.json({ results: [], statuses: [{ status: 'error', error: { httpStatusCode: 404 } }] })]]))
    const { json } = await post({ kind: 'url', url: 'https://dead.example/x' })
    await rc.flush()
    expect(getItemRow(ctx.db, json.id)).toMatchObject({ status: 'error' })
    expect(getItemRow(ctx.db, json.id)?.error).toMatch(/404/)
  })

  it('validates input', async () => {
    expect((await post({ kind: 'url', url: 'http://192.168.1.1/admin' })).status).toBe(400)
    expect((await post({ kind: 'youtube', url: 'https://example.com/' })).status).toBe(400)
    expect((await post({ kind: 'note', title: 'x', text: '' })).status).toBe(400)
    expect((await post({ kind: 'file', attachmentId: 'nope' })).status).toBe(404)
    expect((await post({ kind: 'weird' })).status).toBe(400)
  })

  it('deletes items with their chunks and index rows', async () => {
    const { json } = await post({ kind: 'text', title: 'T', text: 'some text about mangoes' })
    await rc.flush()
    const del = await route('DELETE', '/v1/library/:id').handler(new Request('https://b/'), { id: json.id }, rc)
    expect(await del.json()).toEqual({ ok: true })
    expect(ctx.db.one('SELECT COUNT(*) AS n FROM tools_library_chunks')).toEqual({ n: 0 })
    expect(ctx.db.one('SELECT COUNT(*) AS n FROM tools_library_fts')).toEqual({ n: 0 })
    expect((await route('DELETE', '/v1/library/:id').handler(new Request('https://b/'), { id: json.id }, rc)).status).toBe(404)
  })

  it('GET /v1/library/:id returns the item and optionally its text', async () => {
    const { json } = await post({ kind: 'text', title: 'T', text: 'alpha beta gamma' })
    await rc.flush()
    const res = await route('GET', '/v1/library/:id').handler(new Request('https://b/v1/library/x?text=1'), { id: json.id }, rc)
    expect(await res.json()).toMatchObject({ item: { id: json.id, status: 'ready' }, text: 'alpha beta gamma' })
  })

  it('watchdog retries an interrupted ingestion, then gives up', async () => {
    const item = insertItem(ctx.db, { id: 'stuck1', title: 'x', kind: 'note', request: { kind: 'note', title: 'x', text: 'hello world text' }, now: 1 })
    await onLibraryTimer(`library:${item.id}`, rc)
    await rc.flush()
    expect(getItemRow(ctx.db, item.id)?.status).toBe('ready')
    insertItem(ctx.db, { id: 'stuck2', title: 'y', kind: 'note', request: { kind: 'note', title: 'y', text: 'z' }, now: 1 })
    ctx.db.run('UPDATE tools_library_items SET attempts = 2 WHERE id = ?', 'stuck2')
    await tools.onTimer?.('library:stuck2', rc)
    expect(getItemRow(ctx.db, 'stuck2')).toMatchObject({ status: 'error' })
  })
})

describe('search_library + read_library_item', () => {
  beforeEach(async () => {
    await post({ kind: 'note', title: 'Car insurance', text: note })
    await post({ kind: 'note', title: 'Recipes', text: `# Dal tadka\n\nSoak toor dal, pressure cook 3 whistles, temper with ghee, cumin and garlic.\n\n${'Cooking notes. '.repeat(50)}` })
    await rc.flush()
  })

  it('keeps list, direct reads and semantic searches within the trusted project scope', async () => {
    const { json } = await post({ kind: 'note', title: 'Isolated launch', text: 'confidential project launch', projectId: 'p1' })
    await rc.flush()
    for (const projectId of [undefined, 'p2']) {
      ctx.projectId = projectId
      expect((await searchLibrary.run({ projectId: 'p1' }, ctx)).content).not.toContain('Isolated launch')
      expect((await searchLibrary.run({ query: 'launch', itemId: json.id }, ctx)).content).not.toContain('confidential')
      expect((await readLibraryItem.run({ id: json.id }, ctx)).isError).toBe(true)
    }
    ctx.projectId = 'p1'
    expect((await searchLibrary.run({}, ctx)).content).not.toContain('Car insurance')
    expect((await searchLibrary.run({ query: 'project launch' }, ctx)).content).toContain('confidential')
  })

  it('is hidden until the library has ready items', () => {
    expect(searchLibrary.available?.(fakeCtx())).toBe(false)
    expect(searchLibrary.available?.(ctx)).toBe(true)
  })

  it('finds the passage that answers the question, with item and part labels', async () => {
    const res = await searchLibrary.run({ query: 'what is the deductible for own damage claims' }, ctx)
    expect(res.content.split('\n\n')[1]).toMatch(/^\[1\] Car insurance — part \d+\/\d+ \(itemId=/)
    expect(res.content).toContain('₹2,500')
  })

  it('still works keyword-only when embeddings fail', async () => {
    ctx.models.embed = async () => {
      throw new Error('AI down')
    }
    const res = await searchLibrary.run({ query: 'toor dal whistles' }, ctx)
    expect(res.content).toContain('Recipes')
  })

  it('lists items for an empty query', async () => {
    const res = await searchLibrary.run({}, ctx)
    expect(res.content).toMatch(/Library \(2 items\)/)
  })

  it('reads an item in parts or by question', async () => {
    const id = (await list()).find((i) => i.title === 'Car insurance')?.id ?? ''
    const res = await readLibraryItem.run({ id, question: 'no-claim bonus' }, ctx)
    expect(res.content).toContain('Summary: A short summary')
    expect(res.content).toContain('25% after two claim-free years')
    const missing = await readLibraryItem.run({ id: 'nope' }, ctx)
    expect(missing.isError).toBe(true)
  })
})
