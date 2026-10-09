import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import type { Conversation, Message } from '@/lib/types'
import { filterConversations, searchMessages, snippetAround } from '../search'

function conv(id: string, title: string): Conversation {
  return { id, title, modelKey: 'm', memoryEnabled: true, createdAt: 1, updatedAt: 1 }
}

function msg(id: string, conversationId: string, content: string): Message {
  return { id, conversationId, role: 'user', content, status: 'done', createdAt: 1 }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

describe('searchMessages', () => {
  it('finds conversations by message content, case-insensitively', async () => {
    await db.messages.bulkAdd([
      msg('1', 'c1', 'What is the best way to cook Basmati rice?'),
      msg('2', 'c1', 'basmati again'),
      msg('3', 'c2', 'Tell me about Rust lifetimes'),
      msg('4', 'c3', ''),
    ])
    const found = await searchMessages('BASMATI')
    expect([...found.keys()]).toEqual(['c1'])
    expect(found.get('c1')).toContain('Basmati')
  })

  it('returns nothing for a blank query', async () => {
    await db.messages.add(msg('1', 'c1', 'hello'))
    expect((await searchMessages('  ')).size).toBe(0)
  })
})

describe('filterConversations', () => {
  const all = [conv('c1', 'Rice recipes'), conv('c2', 'Rust help'), conv('c3', 'Trip')]

  it('matches titles or message hits', () => {
    expect(filterConversations(all, 'ru', new Map()).map((c) => c.id)).toEqual(['c2'])
    expect(filterConversations(all, 'kyoto', new Map([['c3', '…Kyoto…']])).map((c) => c.id)).toEqual(['c3'])
  })

  it('returns everything for an empty query', () => {
    expect(filterConversations(all, '', undefined)).toHaveLength(3)
  })
})

describe('snippetAround', () => {
  it('adds ellipses when trimmed', () => {
    const text = `${'a'.repeat(100)} needle ${'b'.repeat(200)}`
    const snippet = snippetAround(text, 101, 6)
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.endsWith('…')).toBe(true)
    expect(snippet).toContain('needle')
    expect(snippetAround('short needle', 6, 6)).toBe('short needle')
  })
})
