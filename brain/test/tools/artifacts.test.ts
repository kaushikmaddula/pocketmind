import { describe, expect, it } from 'vitest'
import { applyEdits, artifactRoutes, createArtifact, sanitizeSvg, updateArtifact, validateArtifact } from '../../src/tools/artifacts'
import { fakeCtx, routeCtx } from './helpers'

describe('validateArtifact', () => {
  it('normalises JSON and rejects bad JSON', () => {
    expect(validateArtifact('json', '{"a":1}')).toBe('{\n  "a": 1\n}')
    expect(() => validateArtifact('json', '{a:1}')).toThrow(/Invalid JSON/)
  })
  it('checks chart specs', () => {
    expect(JSON.parse(validateArtifact('chart', '{"series":[{"name":"a","data":[{"x":1,"y":2}]}]}')).type).toBe('bar')
    expect(() => validateArtifact('chart', '{"series":"nope"}')).toThrow(/series/)
    expect(() => validateArtifact('chart', '{"type":"radar","series":[{"data":[]}]}')).toThrow(/Chart type/)
  })
  it('sanitises SVG', () => {
    const svg = '<svg onload="alert(1)"><script>alert(2)</script><a href="javascript:evil()"><rect onclick="x()" width="10"/></a></svg>'
    const clean = sanitizeSvg(svg)
    expect(clean).not.toMatch(/onload|onclick|<script|javascript:/)
    expect(clean).toContain('<rect width="10"/>')
    expect(() => validateArtifact('svg', '<div>no</div>')).toThrow(/<svg>/)
  })
  it('rejects empty and huge content', () => {
    expect(() => validateArtifact('markdown', '  ')).toThrow(/empty/)
    expect(() => validateArtifact('markdown', 'x'.repeat(300_001))).toThrow(/too large/)
  })
})

describe('applyEdits', () => {
  it('applies unique find/replace edits in order', () => {
    expect(applyEdits('Hello world. Bye world.', [{ find: 'Hello', replace: 'Hi' }, { find: 'Bye world', replace: 'See you' }])).toBe('Hi world. See you.')
  })
  it('refuses ambiguous or missing matches', () => {
    expect(() => applyEdits('a a', [{ find: 'a', replace: 'b' }])).toThrow(/more than once/)
    expect(() => applyEdits('abc', [{ find: 'zzz', replace: 'b' }])).toThrow(/not found/)
  })
})

describe('create/update artifact tools + route', () => {
  it('versions artifacts and serves them over GET /v1/artifacts/:id', async () => {
    const ctx = fakeCtx()
    const created = await createArtifact.run({ kind: 'markdown', title: 'Plan', content: '# Plan\n\n- step one' }, ctx)
    const a = created.artifacts?.[0]
    expect(a).toMatchObject({ kind: 'markdown', title: 'Plan', version: 1 })
    const updated = await updateArtifact.run({ id: a?.id, edits: [{ find: 'step one', replace: 'step one\n- step two' }] }, ctx)
    expect(updated.artifacts?.[0]).toMatchObject({ id: a?.id, version: 2, content: '# Plan\n\n- step one\n- step two' })
    const full = await updateArtifact.run({ id: a?.id, content: '# New', title: 'Plan v3' }, ctx)
    expect(full.artifacts?.[0]).toMatchObject({ version: 3, title: 'Plan v3' })

    const rc = routeCtx(ctx)
    const get = artifactRoutes.find((r) => r.path === '/v1/artifacts/:id')
    const latest = await (await get?.handler(new Request('https://b/v1/artifacts/x'), { id: a?.id ?? '' }, rc))?.json()
    expect(latest).toMatchObject({ version: 3, content: '# New' })
    const v1 = await (await get?.handler(new Request('https://b/v1/artifacts/x?version=1'), { id: a?.id ?? '' }, rc))?.json()
    expect(v1).toMatchObject({ version: 1, title: 'Plan' })
    const versions = artifactRoutes.find((r) => r.path === '/v1/artifacts/:id/versions')
    const vs = (await (await versions?.handler(new Request('https://b/'), { id: a?.id ?? '' }, rc))?.json()) as { versions: unknown[] }
    expect(vs.versions.length).toBe(3)
    const missing = await get?.handler(new Request('https://b/'), { id: 'nope' }, rc)
    expect(missing?.status).toBe(404)
  })
  it('returns model-actionable errors', async () => {
    const ctx = fakeCtx()
    expect((await createArtifact.run({ kind: 'pdf', title: 'x', content: 'y' }, ctx)).isError).toBe(true)
    expect((await createArtifact.run({ kind: 'json', title: 'x', content: '{bad' }, ctx)).content).toMatch(/Invalid JSON/)
    expect((await updateArtifact.run({ id: 'missing', content: 'x' }, ctx)).content).toMatch(/no artifact/)
  })
})
