import { describe, expect, it } from 'vitest'
import type { Message } from '@/lib/types'
import { chatTotals, metaLine, rowPropsEqual, sameMessage } from '../messageUtils'

const base: Message = { id: 'm1', conversationId: 'c1', role: 'assistant', content: 'Hello', status: 'done', createdAt: 1 }

describe('messageUtils', () => {
  it('sums tokens and cost', () => {
    const totals = chatTotals([
      { usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.001 } },
      { usage: { inputTokens: 10 } },
      {},
    ])
    expect(totals).toEqual({ tokens: 160, costUsd: 0.001, hasCost: true })
    expect(chatTotals([{}]).hasCost).toBe(false)
  })

  it('formats the meta line', () => {
    expect(metaLine('GPT-4o', { inputTokens: 1000, outputTokens: 234, costUsd: 0.0012 })).toBe('GPT-4o · $0.0012 · 1.2k tokens')
    expect(metaLine('GPT-4o', undefined, true)).toBe('GPT-4o · Stopped')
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
