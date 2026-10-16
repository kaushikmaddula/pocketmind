import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => {
  const real = await vi.importActual<typeof import('../../src/core/api')>('../../src/core/api')
  const fake = await import('./core-fake')
  return { ...real, ...fake.api }
})

import type { MemoryKind } from '../../../shared/protocol'
import { applyCuration, buildCurateInput, clusterMemories, curateMemories } from '../../src/harness/memory/curate'
import { applyOps, buildExtractInput, learnAndNotify, learnFromTurn, memoryNote, parseOps } from '../../src/harness/memory/extract'
import { recencyBoost, retrieve, scoreMemories, searchMemories, selectMemories, useBoost } from '../../src/harness/memory/retrieve'
import { numbersOf, saveMemory } from '../../src/harness/memory/save'
import { getMemory, guessKind, insertMemory, listMemories, normalizeVector, type StoredMemory } from '../../src/harness/memory/store'
import { putInterview } from '../../src/harness/state'
import { store } from './core-fake'
import { fakeDb, fakeEmbed, fakeModels, fakeRouteContext, fakeRunContext, msg, NOW } from './fakes'

const DAY = 86_400_000
const now = NOW.getTime()

function mem(id: string, text: string, kind: MemoryKind = 'fact', extra: Partial<StoredMemory> = {}): StoredMemory {
  return { id, text, kind, source: 'auto', createdAt: now - 10 * DAY, updatedAt: now - 10 * DAY, useCount: 0, ...extra }
}

/** A unit vector along axis i plus a shared component, with similarity to the query controlled exactly. */
function vecWithSim(sim: number): Float32Array {
  // query = e0; memory = sim*e0 + sqrt(1-sim²)*e1
  return new Float32Array([sim, Math.sqrt(1 - sim * sim), 0])
}
const QUERY = new Float32Array([1, 0, 0])

describe('retrieval scoring', () => {
  it('admits strongly similar memories even in a small set', () => {
    const scored = scoreMemories([mem('a', 'x', 'fact', { embedding: vecWithSim(0.6) }), mem('b', 'y', 'fact', { embedding: vecWithSim(0.45) })], { message: QUERY, text: '' }, now)
    expect(scored.find((s) => s.memory.id === 'a')!.eligible).toBe(true)
    expect(scored.find((s) => s.memory.id === 'b')!.eligible).toBe(false)
  })

  it('uses the z-score in larger sets: a 0.47 that stands out qualifies, a flat field does not', () => {
    const field = Array.from({ length: 10 }, (_, i) => mem(`f${i}`, `filler ${i}`, 'fact', { embedding: vecWithSim(0.38 + (i % 3) * 0.01) }))
    const standout = mem('s', 'standout', 'fact', { embedding: vecWithSim(0.47) })
    const scored = scoreMemories([...field, standout], { message: QUERY, text: '' }, now)
    expect(scored.find((s) => s.memory.id === 's')!.eligible).toBe(true)
    expect(scored.filter((s) => s.eligible).map((s) => s.memory.id)).toEqual(['s'])
  })

  it('gives a keyword bonus for shared words', () => {
    const a = mem('a', 'Building Reel Vault, an app for saving reels', 'project', { embedding: vecWithSim(0.5) })
    const b = mem('b', 'Likes filter coffee', 'preference', { embedding: vecWithSim(0.5) })
    const [sa, sb] = scoreMemories([a, b], { message: QUERY, text: 'write the app store text for my reels app' }, now)
    expect(sa!.relevance).toBeGreaterThan(sb!.relevance)
  })

  it('falls back to keyword overlap when there are no embeddings', () => {
    const scored = scoreMemories([mem('a', 'Vegetarian, no eggs'), mem('b', 'Lives in Pune')], { text: 'a vegetarian dinner idea' }, now)
    expect(scored.map((s) => s.eligible)).toEqual([true, false])
  })

  it('boosts recent and often-used memories, but only a little', () => {
    expect(recencyBoost({ updatedAt: now }, now)).toBeCloseTo(0.04)
    expect(recencyBoost({ updatedAt: now - 45 * DAY }, now)).toBeCloseTo(0.02)
    expect(useBoost({ useCount: 0 })).toBe(0)
    expect(useBoost({ useCount: 20 })).toBeCloseTo(0.03)
    expect(useBoost({ useCount: 500 })).toBeCloseTo(0.03)
  })

  it('always includes pinned + instructions, then relevant ones within the budget', () => {
    const all = [
      mem('i', 'Always give prices in rupees', 'instruction'),
      mem('p', 'Pinned thing', 'fact', { pinned: true }),
      mem('r1', 'Relevant one', 'fact', { embedding: vecWithSim(0.7) }),
      mem('r2', 'Relevant two', 'fact', { embedding: vecWithSim(0.6) }),
      mem('n', 'Not relevant', 'fact', { embedding: vecWithSim(0.2) }),
    ]
    const { always, relevant } = selectMemories(all, { message: QUERY, text: '' }, now)
    expect(always.map((m) => m.id)).toEqual(['p', 'i'])
    expect(relevant.map((r) => r.memory.id)).toEqual(['r1', 'r2'])
    const tight = selectMemories(all, { message: QUERY, text: '' }, now, 20)
    expect(tight.relevant.length).toBeLessThan(2)
  })

  it('retrieve() marks the memories it used', () => {
    const db = fakeDb()
    const a = insertMemory(db, { text: 'Prefers aisle seats', kind: 'preference', source: 'manual', embedding: fakeEmbed('prefers aisle seats flights') }, now - DAY)
    insertMemory(db, { text: 'Owns a red scooter', kind: 'fact', source: 'auto', embedding: fakeEmbed('owns red scooter') }, now - DAY)
    const out = retrieve(db, { message: normalizeVector(fakeEmbed('book flights with aisle seats')), text: 'book flights with aisle seats' }, now)
    expect(out.memories.map((m) => m.id)).toEqual([a.id])
    expect(getMemory(db, a.id)).toMatchObject({ useCount: 1, lastUsedAt: now })
  })

  it('searchMemories ranks by relevance', () => {
    const db = fakeDb()
    insertMemory(db, { text: 'Sister getting married in December', kind: 'person', source: 'auto', embedding: fakeEmbed('sister getting married december') }, now)
    insertMemory(db, { text: 'Uses an iPhone', kind: 'fact', source: 'auto', embedding: fakeEmbed('uses iphone') }, now)
    const hits = searchMemories(db, { message: normalizeVector(fakeEmbed('gift for my sister wedding')), text: 'gift for my sister wedding' }, now)
    expect(hits[0]?.memory.text).toContain('Sister')
  })
})

describe('guessKind', () => {
  it.each([
    ['Always answer in Hinglish', 'instruction'],
    ['Prefers dark mode', 'preference'],
    ['Wants to save ₹5 lakh by March', 'goal'],
    ['Building a billing app for a phone shop', 'project'],
    ['Sister lives in Bangalore', 'person'],
    ['Lives in Hyderabad', 'fact'],
  ])('%s → %s', (text, kind) => {
    expect(guessKind(text)).toBe(kind)
  })
})

describe('saveMemory', () => {
  it('dedupes exact and near-duplicate memories', async () => {
    const db = fakeDb()
    const models = fakeModels()
    const first = await saveMemory(db, models, { text: 'Lives in Hyderabad', kind: 'fact', source: 'manual' }, now)
    expect(first.outcome).toBe('created')
    expect((await saveMemory(db, models, { text: 'lives in hyderabad.', kind: 'fact', source: 'manual' }, now)).outcome).toBe('existing')
    // same words, more specific: replaces when preferNew
    const near = await saveMemory(db, models, { text: 'Lives in Hyderabad (Gachibowli)', kind: 'fact', source: 'auto' }, now, { preferNew: true })
    expect(['replaced', 'created']).toContain(near.outcome)
    expect(listMemories(db).length).toBeGreaterThanOrEqual(1)
  })
  it('treats a near-duplicate with a different number as a change (live bug: new budget was dropped as "already known")', async () => {
    const db = fakeDb()
    const models = fakeModels()
    const old = await saveMemory(db, models, { text: 'Budget for a new laptop is about ₹1.5 lakh', kind: 'goal', source: 'manual' }, now)
    const next = await saveMemory(db, models, { text: 'Budget for a new laptop is ₹2 lakh', kind: 'goal', source: 'manual' }, now, { preferNew: true })
    expect(next.outcome).toBe('replaced')
    expect(next.memory.id).toBe(old.memory.id)
    expect(listMemories(db).map((m) => m.text)).toEqual(['Budget for a new laptop is ₹2 lakh'])
    expect(numbersOf('₹2,00,000 and 1.5')).toBe('1.5|200000')
  })
  it('refuses secrets', async () => {
    await expect(saveMemory(fakeDb(), fakeModels(), { text: 'my password is hunter2', kind: 'fact', source: 'manual' }, now)).rejects.toThrow(/secret/)
    await expect(saveMemory(fakeDb(), fakeModels(), { text: 'Card 4111 1111 1111 1111', kind: 'fact', source: 'manual' }, now)).rejects.toThrow()
  })
  it('still saves (without embedding) when embeddings are down', async () => {
    const db = fakeDb()
    const models = fakeModels()
    models.failEmbed = true
    const res = await saveMemory(db, models, { text: 'Drinks filter coffee', kind: 'preference', source: 'manual' }, now)
    expect(res.outcome).toBe('created')
    expect(listMemories(db, { withEmbeddings: true })[0]?.embedding).toBeUndefined()
  })
})

describe('extraction ops', () => {
  const ids = new Map([
    ['m1', 'real-1'],
    ['m2', 'real-2'],
  ])
  it('parses ops, maps short ids, drops unknown ids and secrets, delete wins', () => {
    const ops = parseOps(
      {
        add: [{ text: 'Lives in Pune', kind: 'fact' }, { text: 'lives in pune', kind: 'fact' }, { text: 'API key sk-abcdefghijklmnop', kind: 'fact' }, 'Plain string add'],
        update: [
          { id: 'm1', text: 'Works at Acme as PM', kind: 'fact' },
          { id: 'm2', text: 'x y z', kind: 'bogus' },
          { id: 'm9', text: 'unknown' },
        ],
        delete: ['m2', 'm7'],
      },
      ids,
    )
    expect(ops.add).toEqual([
      { text: 'Lives in Pune', kind: 'fact' },
      { text: 'Plain string add', kind: 'fact' },
    ])
    expect(ops.update).toEqual([{ id: 'real-1', text: 'Works at Acme as PM', kind: 'fact' }])
    expect(ops.delete).toEqual(['real-2'])
  })
  it('caps adds at 3', () => {
    const ops = parseOps({ add: ['a1 fact', 'a2 fact', 'a3 fact', 'a4 fact'].map((text) => ({ text, kind: 'fact' })) }, new Map())
    expect(ops.add).toHaveLength(3)
  })
  it('applies adds, updates and deletes with dedupe', async () => {
    const db = fakeDb()
    const models = fakeModels()
    const keep = insertMemory(db, { text: 'Works at Acme', kind: 'fact', source: 'auto', embedding: fakeEmbed('works at acme') }, now)
    const drop = insertMemory(db, { text: 'Lives in Delhi', kind: 'fact', source: 'auto', embedding: fakeEmbed('lives in delhi') }, now)
    const applied = await applyOps(
      db,
      models,
      { add: [{ text: 'Has a cat named Miso', kind: 'person' }, { text: 'Works at Acme', kind: 'fact' }], update: [{ id: keep.id, text: 'Works at Acme as a product manager' }], delete: [drop.id] },
      { now, conversationId: 'conv1' },
    )
    expect(applied.added.map((m) => m.text)).toEqual(['Has a cat named Miso'])
    expect(applied.updated.map((m) => m.text)).toEqual(['Works at Acme as a product manager'])
    expect(applied.removed.map((m) => m.text)).toEqual(['Lives in Delhi'])
    expect(memoryNote(applied)).toBe('Remembered: Has a cat named Miso · Updated: Works at Acme as a product manager · Forgot: Lives in Delhi')
    expect(listMemories(db).find((m) => m.text.includes('Miso'))?.sourceConversationId).toBe('conv1')
  })
  it('builds input with short ids and kinds', () => {
    const { input, ids: map } = buildExtractInput([mem('x1', 'Lives in Pune')], 'I moved to Hyderabad', 'Noted!', '2026-10-16')
    expect(input).toContain('[m1] (fact) Lives in Pune')
    expect(input).toContain('Today: 2026-10-16')
    expect(map.get('m1')).toBe('x1')
  })
})

describe('learnFromTurn / learnAndNotify', () => {
  beforeEach(() => store.reset())
  const turn = (user: string, reply = 'Sure.') => {
    const assistantMessage = msg('assistant', reply)
    store.messages.set(assistantMessage.id, assistantMessage)
    return { conversationId: 'conv1', userMessage: msg('user', user), assistantMessage }
  }

  it('skips incognito, disabled learning, interviews and small talk without calling the model', async () => {
    const inc = fakeRunContext({ incognito: true })
    expect(await learnFromTurn(turn('I moved to Pune'), inc)).toBeUndefined()
    const off = fakeRunContext({ settings: { autoLearn: false } })
    expect(await learnFromTurn(turn('I moved to Pune'), off)).toBeUndefined()
    const interview = fakeRunContext()
    putInterview(interview, { conversationId: 'conv1', startedAt: now, turns: 1 })
    expect(await learnFromTurn(turn('I moved to Pune'), interview)).toBeUndefined()
    const small = fakeRunContext()
    expect(await learnFromTurn(turn('thanks!'), small)).toBeUndefined()
    for (const c of [inc, off, interview, small]) expect(c.models.calls).toHaveLength(0)
  })

  it('learns, emits a memory event and stamps the assistant message', async () => {
    const ctx = fakeRunContext()
    ctx.models.jsonReplies.memory = { add: [{ text: 'Moved to Pune in October 2026', kind: 'fact' }], update: [], delete: [] }
    const t = turn('I just moved to Pune this month')
    const note = await learnAndNotify(t, ctx)
    expect(note).toBe('Remembered: Moved to Pune in October 2026')
    expect(ctx.events).toContainEqual({ type: 'memory', note, added: 1, updated: 0, removed: 0 })
    expect(store.messages.get(t.assistantMessage.id)?.memoryNote).toBe(note)
    const call = ctx.models.calls.find((c) => c.req.feature === 'memory')!
    expect(String(call.req.messages[1]?.content)).toContain('I just moved to Pune')
  })

  it('never throws when the helper fails', async () => {
    const ctx = fakeRunContext()
    ctx.models.failJson.add('memory')
    ctx.models.textReplies.memory = 'garbage'
    await expect(learnAndNotify(turn('I like trains a lot'), ctx)).resolves.toBeUndefined()
  })
})

describe('curator', () => {
  it('clusters near memories only', () => {
    const a = mem('a', 'Lives in Pune', 'fact', { embedding: normalizeVector(fakeEmbed('lives pune')) })
    const b = mem('b', 'Lives in Pune city', 'fact', { embedding: normalizeVector(fakeEmbed('lives pune city')) })
    const c = mem('c', 'Likes cricket', 'preference', { embedding: normalizeVector(fakeEmbed('likes cricket')) })
    const groups = clusterMemories([a, b, c], 0.7)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.map((m) => m.id).sort()).toEqual(['a', 'b'])
  })
  it('applies merges and deletes, never deleting pinned memories', () => {
    const db = fakeDb()
    const p = insertMemory(db, { text: 'Lives in Pune', kind: 'fact', pinned: true, source: 'manual' }, now)
    const q = insertMemory(db, { text: 'Based in Pune', kind: 'fact', source: 'auto' }, now)
    const old = insertMemory(db, { text: 'Flight to Goa on 2026-01-02', kind: 'event', source: 'auto' }, now)
    const pinnedEvent = insertMemory(db, { text: 'Anniversary 2026-02-14', kind: 'event', pinned: true, source: 'manual' }, now)
    const ids = new Map([
      ['m1', p],
      ['m2', q],
      ['m3', old],
      ['m4', pinnedEvent],
    ])
    const res = applyCuration({ db }, { merges: [{ ids: ['m2', 'm1'], text: 'Lives in Pune (Baner)', kind: 'fact' }], deletes: ['m3', 'm4', 'm1'] }, ids, now)
    expect(res).toEqual({ merged: 1, deleted: 1 })
    const left = listMemories(db).map((m) => m.text)
    expect(left).toEqual(expect.arrayContaining(['Lives in Pune (Baner)', 'Anniversary 2026-02-14']))
    expect(left).not.toContain('Flight to Goa on 2026-01-02')
    expect(getMemory(db, p.id)?.pinned).toBe(true)
  })
  it('runs end to end with the helper and backfills embeddings', async () => {
    const ctx = fakeRouteContext()
    insertMemory(ctx.db, { text: 'Lives in Pune', kind: 'fact', source: 'auto' }, now)
    insertMemory(ctx.db, { text: 'Lives in Pune Maharashtra', kind: 'fact', source: 'auto' }, now)
    ctx.models.jsonReplies.memory = (req: { messages: { content: unknown }[] }) => {
      const text = String(req.messages[1]?.content)
      const ids = [...text.matchAll(/\[(m\d+)\]/g)].map((m) => m[1])
      return { merges: [{ ids, text: 'Lives in Pune, Maharashtra', kind: 'fact' }], deletes: [] }
    }
    const report = await curateMemories(ctx)
    expect(report.embedded).toBeGreaterThanOrEqual(2)
    expect(report.merged).toBe(1)
    expect(listMemories(ctx.db).map((m) => m.text)).toEqual(['Lives in Pune, Maharashtra'])
    expect(listMemories(ctx.db, { withEmbeddings: true })[0]?.embedding).toBeDefined()
  })
  it('labels groups and events for the helper', () => {
    const { input } = buildCurateInput([[mem('a', 'A'), mem('b', 'B')]], [mem('e', 'Trip on 2026-01-01', 'event')], '2026-10-16')
    expect(input).toContain('Group 1:')
    expect(input).toContain('[m3] (event,')
  })
})
