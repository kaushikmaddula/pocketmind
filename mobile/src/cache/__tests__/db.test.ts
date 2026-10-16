import type { Conversation, Message } from '@shared/protocol'
import { Cache, type SqlDb } from '../db'

/** node:sqlite stands in for expo-sqlite so the real SQL runs in tests. */
function nodeDb(): SqlDb {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => { exec(sql: string): void; prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] } } }
  const db = new DatabaseSync(':memory:')
  return {
    execAsync: async (sql) => db.exec(sql.replace(/PRAGMA journal_mode = WAL;/, '')),
    runAsync: async (sql, params) => db.prepare(sql).run(...params),
    getAllAsync: async <T,>(sql: string, params: (string | number | null)[]) => db.prepare(sql).all(...params) as T[],
  }
}

const conv = (id: string, updatedAt: number, extra: Partial<Conversation> = {}): Conversation => ({ id, title: id, createdAt: 0, updatedAt, ...extra })
const msg = (id: string, conversationId: string, createdAt: number, text = id): Message => ({ id, conversationId, role: 'user', text, status: 'complete', createdAt })

describe('offline cache', () => {
  let cache: Cache
  beforeEach(() => {
    cache = new Cache(nodeDb())
  })

  it('stores conversations newest first and filters by project', async () => {
    await cache.saveConversations([conv('a', 1), conv('b', 3, { projectId: 'p' }), conv('c', 2)])
    expect((await cache.listConversations()).map((c) => c.id)).toEqual(['b', 'c', 'a'])
    expect((await cache.listConversations('p')).map((c) => c.id)).toEqual(['b'])
    expect((await cache.getConversation('c'))?.updatedAt).toBe(2)
  })

  it('prunes chats the Brain no longer has but keeps local ones', async () => {
    await cache.saveConversations([conv('a', 1), conv('b', 2), conv('local-1', 3)])
    await cache.saveMessages('a', [msg('m1', 'a', 1)])
    await cache.saveConversations([conv('b', 5)], { prune: true })
    expect((await cache.listConversations()).map((c) => c.id)).toEqual(['b', 'local-1'])
    expect(await cache.getMessages('a')).toEqual([])
  })

  it('keeps messages in order and replaces a whole conversation', async () => {
    await cache.saveMessages('a', [msg('m2', 'a', 2), msg('m1', 'a', 1)])
    expect((await cache.getMessages('a')).map((m) => m.id)).toEqual(['m1', 'm2'])
    await cache.saveMessages('a', [msg('m1', 'a', 1, 'edited')], { replace: true })
    expect(await cache.getMessages('a')).toEqual([msg('m1', 'a', 1, 'edited')])
    await cache.saveMessages('a', [msg('m3', 'a', 3)])
    expect((await cache.getMessages('a')).map((m) => m.id)).toEqual(['m1', 'm3'])
  })

  it('queues offline sends and moves a local chat to its real id', async () => {
    await cache.saveConversation(conv('local-x', 1, { title: 'Draft chat' }))
    await cache.saveMessages('local-x', [msg('q1', 'local-x', 1, 'hello offline')])
    await cache.enqueue({ id: 'q1', conversationId: 'local-x', request: { text: 'hello offline', clientRequestId: 'q1' }, files: [], createdAt: 1, attempts: 0 })
    expect(await cache.outbox()).toHaveLength(1)

    await cache.renameConversation('local-x', 'c-real')
    expect(await cache.getConversation('local-x')).toBeNull()
    expect((await cache.getConversation('c-real'))?.title).toBe('Draft chat')
    expect((await cache.getMessages('c-real'))[0]?.conversationId).toBe('c-real')
    const [queued] = await cache.outbox('c-real')
    expect(queued?.request.conversationId).toBe('c-real')

    await cache.dequeue('q1')
    expect(await cache.outbox()).toEqual([])
  })

  it('clears everything', async () => {
    await cache.saveConversations([conv('a', 1)])
    await cache.saveMessages('a', [msg('m', 'a', 1)])
    await cache.clear()
    expect(await cache.listConversations()).toEqual([])
    expect(await cache.getMessages('a')).toEqual([])
  })
})
