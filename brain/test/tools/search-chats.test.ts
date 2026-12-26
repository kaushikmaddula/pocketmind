import { describe, expect, it, vi } from 'vitest'
import type { SearchHit } from '../../../shared/protocol'
import { ftsSafe, searchChats } from '../../src/tools/search-chats'
import { fakeCtx } from './helpers'

const corpus: SearchHit[] = [
  { conversationId: 'c1', messageId: 'm1', title: 'Car app pricing', snippet: 'We decided the car app will cost ₹199 per month with a 7-day trial.', score: 1, createdAt: Date.parse('2026-09-02T10:00:00Z') },
  { conversationId: 'c2', messageId: 'm2', title: 'Goa trip', snippet: 'Budget for Goa: ₹40,000 for 4 days including flights.', score: 1, createdAt: Date.parse('2026-08-20T10:00:00Z') },
  { conversationId: 'c3', messageId: 'm3', title: 'Random', snippet: 'Talked about the weather and cars in general.', score: 1, createdAt: Date.parse('2026-07-01T10:00:00Z') },
]
const queries: string[] = []
const scopes: (string | null | undefined)[] = []
vi.mock('../../src/core/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/api')>()),
  // a crude FTS stand-in: every query word must appear
  searchMessages: (_db: unknown, q: string, limit = 20, scope?: string | null) => {
    scopes.push(scope)
    queries.push(q)
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return corpus.filter((h) => words.every((w) => `${h.title} ${h.snippet}`.toLowerCase().includes(w))).slice(0, limit)
  },
}))

describe('search_chats', () => {
  it('sanitises FTS syntax', () => {
    expect(ftsSafe('"car app" -pricing OR (x)')).toBe('car app pricing OR x')
  })

  it('falls back to single terms when the phrase finds nothing, then ranks by meaning', async () => {
    queries.length = 0
    const res = await searchChats.run({ query: 'what did I decide about the car app pricing?' }, fakeCtx())
    expect(queries[0]).toBe('what did I decide about the car app pricing')
    expect(queries.length).toBeGreaterThan(1)
    const first = res.content.split('\n\n')[1] ?? ''
    expect(first).toContain('"Car app pricing" — 2 Sept 2026')
    expect(first).toContain('conversationId=c1, messageId=m1')
  })

  it('marks the current chat and handles no results', async () => {
    const res = await searchChats.run({ query: 'goa budget' }, fakeCtx({ conversationId: 'c2' }))
    expect(res.content).toContain('(this chat)')
    expect((await searchChats.run({ query: 'zebra' }, fakeCtx())).content).toMatch(/No past chats/)
  })

  it('keeps at most two hits per conversation', async () => {
    const before = corpus.length
    for (let i = 0; i < 4; i++) corpus.push({ conversationId: 'c9', messageId: `x${i}`, title: 'Car app pricing again', snippet: `car app pricing note ${i}`, score: 1, createdAt: 1 })
    const res = await searchChats.run({ query: 'car app pricing' }, fakeCtx())
    expect(res.content.match(/conversationId=c9/g)?.length).toBe(2)
    corpus.splice(before)
  })

  it('passes a trusted scope to every FTS operation, including fallback terms', async () => {
    for (const projectId of [undefined, 'p1']) {
      scopes.length = 0
      await searchChats.run({ query: 'car plan proposal', projectId: 'forged' }, fakeCtx({ projectId }))
      expect(scopes.length).toBeGreaterThan(1)
      expect(scopes.every((s) => s === (projectId ?? null))).toBe(true)
    }
  })

  it('is unavailable in incognito', () => {
    expect(searchChats.available?.(fakeCtx({ memoryDisabled: true }))).toBe(false)
    expect(searchChats.available?.(fakeCtx({ incognito: true }))).toBe(false)
    expect(searchChats.available?.(fakeCtx())).toBe(true)
  })
})
