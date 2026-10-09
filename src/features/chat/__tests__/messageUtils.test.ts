import { describe, expect, it } from 'vitest'
import type { Message } from '@/lib/types'
import { chatTotals, mergeCitations, mergeUsage, metaLine, rowPropsEqual, sameMessage } from '../messageUtils'

const base: Message = { id: 'm1', conversationId: 'c1', role: 'assistant', content: 'Hello', status: 'done', createdAt: 1 }

describe('messageUtils', () => {
  it('sums tokens and cost', () => {
    const totals = chatTotals([
      { usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.001 } },
      { usage: { inputTokens: 10 } },
      {},
    ])
    expect(totals).toEqual({ tokens: 160, cachedTokens: 0, costUsd: 0.001, hasCost: true })
    expect(chatTotals([{ usage: { inputTokens: 900, cachedInputTokens: 800, outputTokens: 10 } }]).cachedTokens).toBe(800)
    expect(chatTotals([{}]).hasCost).toBe(false)
  })

  it('formats the meta line', () => {
    expect(metaLine('GPT-4o', { inputTokens: 1000, outputTokens: 234, costUsd: 0.0012 })).toBe('GPT-4o · $0.0012 · 1.2k tokens')
    expect(metaLine('GPT-4o', undefined, true)).toBe('GPT-4o · Stopped')
    expect(metaLine('GPT-4o', undefined, true, true)).toBe('GPT-4o · Interrupted')
    expect(metaLine('GPT-4o', { inputTokens: 1000, costUsd: 0.0012 }, false, false, false)).toBe('GPT-4o · $0.0012')
  })

  it('merges usage and citations for continued replies', () => {
    expect(mergeUsage(undefined, { outputTokens: 1 })).toEqual({ outputTokens: 1 })
    expect(mergeUsage({ inputTokens: 10, costUsd: 0.1 }, { inputTokens: 5, outputTokens: 2 })).toEqual({ inputTokens: 15, outputTokens: 2, costUsd: 0.1 })
    const a = { url: 'https://a.example' }
    const b = { url: 'https://b.example' }
    expect(mergeCitations([a], [a, b])).toEqual([a, b])
    const next = [b]
    expect(mergeCitations([], next)).toBe(next)
  })

  it('compares interrupted flags and citations', () => {
    expect(sameMessage(base, { ...base, interrupted: true })).toBe(false)
    expect(sameMessage({ ...base, citations: [{ url: 'u' }] }, { ...base, citations: [{ url: 'u' }] })).toBe(true)
    expect(sameMessage({ ...base, citations: [{ url: 'u' }] }, { ...base, citations: [{ url: 'v' }] })).toBe(false)
  })

  it('compares messages by value', () => {
    expect(sameMessage(base, { ...base, usage: undefined })).toBe(true)
    expect(sameMessage(base, { ...base, content: 'Hellp' })).toBe(false)
    expect(sameMessage(base, { ...base, status: 'error' })).toBe(false)
    expect(sameMessage({ ...base, usage: { costUsd: 1 } }, { ...base, usage: { costUsd: 1 } })).toBe(true)
  })

  it('memo comparator checks message by value and other props by identity', () => {
    const actions = {}
    expect(rowPropsEqual({ message: base, actions, last: true }, { message: { ...base }, actions, last: true })).toBe(true)
    expect(rowPropsEqual({ message: base, actions, last: true }, { message: base, actions, last: false })).toBe(false)
    expect(rowPropsEqual({ message: base, actions }, { message: base, actions: {} })).toBe(false)
  })
})
