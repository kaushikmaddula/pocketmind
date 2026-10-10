// @vitest-environment node
// Node's Blob survives fake-indexeddb's structuredClone; jsdom's does not.
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { getSettings, updateSettings } from '@/lib/settings'
import type { Assistant, Conversation, Memory, Message } from '@/lib/types'
import { SnapshotDamagedError } from '../parts'
import {
  applySnapshot,
  attachDownloaded,
  collectLocal,
  newerRecords,
  parseSnapshot,
  planMessages,
  serializeSnapshot,
  SnapshotFormatError,
  type SnapshotData,
  type SnapshotMessage,
} from '../snapshot'
import type { PendingAttachment } from '../state'

const bytes = new Uint8Array([1, 2, 3, 250])
const conv = (id: string, updatedAt: number, title = id): Conversation => ({ id, title, modelKey: 'openai:gpt-5', memoryEnabled: true, createdAt: 1, updatedAt })
const memory = (id: string, updatedAt: number, text = id): Memory => ({ id, text, source: 'manual', createdAt: 1, updatedAt })
const msg = (id: string, conversationId: string, extra: Partial<Message> = {}): Message => ({
  id,
  conversationId,
  role: 'user',
  content: `text ${id}`,
  status: 'done',
  createdAt: 10,
  ...extra,
})

function snapshot(partial: Partial<SnapshotData>): SnapshotData {
  return { app: 'pocketmind', format: 1, conversations: [], messages: [], memories: [], assistants: [], prompts: [], settings: {}, att: {}, ...partial }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

describe('collectLocal', () => {
  it('takes chats, memories, user assistants, prompts and settings with keys, minus Blobs, lock, sync and onboarding', async () => {
    const builtIn: Assistant = { id: 'b1', name: 'General', emoji: '💬', instructions: '', memoryEnabled: true, builtIn: true, createdAt: 1, updatedAt: 1 }
    const mine: Assistant = { ...builtIn, id: 'u1', name: 'Chef', builtIn: undefined }
    await db.assistants.bulkPut([builtIn, mine])
    await db.conversations.put(conv('c1', 5))
    await db.messages.put(
      msg('m1', 'c1', {
        attachments: [{ id: 'a1', kind: 'image', name: 'p.jpg', mimeType: 'image/jpeg', size: 4, blob: new Blob([bytes], { type: 'image/jpeg' }) }],
        images: [{ id: 'i1', mimeType: 'image/png', blob: new Blob([bytes]) }],
      }),
    )
    await db.memories.put(memory('mem1', 3))
    await db.models.put({ key: 'openai:gpt-5', provider: 'openai', id: 'gpt-5', name: 'GPT-5', inputModalities: ['text'], outputModalities: ['text'], supportsReasoning: false, supportsTools: false, kind: 'chat' })
    await updateSettings({
      keys: { openai: 'sk-test' },
      onboarded: true,
      theme: 'dark',
      lock: { pinHash: 'h', salt: 's', iterations: 1, autoLockMinutes: 1 },
      sync: { enabled: true, code: 'X'.repeat(26), deviceId: 'd', since: 1 },
    })

    const { data, blobs } = await collectLocal()
    expect(data.assistants.map((a) => a.id)).toEqual(['u1'])
    expect(data.conversations).toHaveLength(1)
    expect(data.memories).toHaveLength(1)
    expect(data.settings.keys).toEqual({ openai: 'sk-test' })
    expect(data.settings.theme).toBe('dark')
    expect(data.settings).not.toHaveProperty('lock')
    expect(data.settings).not.toHaveProperty('sync')
    expect(data.settings).not.toHaveProperty('onboarded')
    expect(data).not.toHaveProperty('models')
    expect(data.messages[0]!.attachments).toEqual([{ id: 'a1', kind: 'image', name: 'p.jpg', mimeType: 'image/jpeg', size: 4 }])
    expect(data.messages[0]!.images).toEqual([{ id: 'i1', mimeType: 'image/png' }])
    expect(blobs.map((b) => b.id)).toEqual(['a1', 'i1'])
    expect(serializeSnapshot({ ...data, att: {} })).not.toContain('XXXXXXXX')
  })

  it('keeps attachments that are still downloading in place', async () => {
    await db.messages.put(msg('m1', 'c1', { attachments: [{ id: 'a2', kind: 'file', name: 'b.pdf', mimeType: 'application/pdf', size: 1, blob: new Blob(['x']) }] }))
    const pending: Record<string, PendingAttachment> = {
      a1: { messageId: 'm1', kind: 'attachment', meta: { id: 'a1', kind: 'image', name: 'a.jpg', mimeType: 'image/jpeg', size: 4 }, index: 0, parts: 1 },
    }
    const { data, blobs } = await collectLocal(pending)
    expect(data.messages[0]!.attachments!.map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(blobs.map((b) => b.id)).toEqual(['a2'])
  })
})

describe('serializeSnapshot', () => {
  it('is stable regardless of settings key order', () => {
    const a = serializeSnapshot(snapshot({ settings: { theme: 'dark', keys: { xai: 'x', openai: 'o' } }, att: { b: 1, a: 2 } }))
    const b = serializeSnapshot(snapshot({ settings: { keys: { openai: 'o', xai: 'x' }, theme: 'dark' }, att: { a: 2, b: 1 } }))
    expect(a).toBe(b)
  })
})

describe('parseSnapshot', () => {
  it('validates records, settles interrupted streams and drops what never syncs', () => {
    const json = JSON.stringify(
      snapshot({
        conversations: [conv('c1', 1), { id: 'bad' } as unknown as Conversation],
        messages: [msg('m1', 'c1', { status: 'streaming' }) as SnapshotMessage, { id: 'nope' } as unknown as SnapshotMessage],
        assistants: [{ id: 'b', name: 'n', emoji: 'e', instructions: '', memoryEnabled: true, builtIn: true, createdAt: 1, updatedAt: 1 }],
        settings: { keys: { openai: 'sk', bogus: 'x' } as never, lock: { pinHash: 'x' } as never, onboarded: false, theme: 'neon' as never, futureFlag: 7 } as never,
        att: { a1: 2, bad: 0 as never },
      }),
    )
    const s = parseSnapshot(json)
    expect(s.conversations.map((c) => c.id)).toEqual(['c1'])
    expect(s.messages).toHaveLength(1)
    expect(s.messages[0]!.status).toBe('stopped')
    expect(s.assistants).toEqual([])
    expect(s.settings).toEqual({ keys: { openai: 'sk' }, futureFlag: 7 })
    expect(s.att).toEqual({ a1: 2 })
  })

  it('refuses newer formats and reports garbage as damage', () => {
    expect(() => parseSnapshot(JSON.stringify({ ...snapshot({}), format: 2 }))).toThrow(SnapshotFormatError)
    expect(() => parseSnapshot('{not json')).toThrow(SnapshotDamagedError)
    expect(() => parseSnapshot('{"app":"other"}')).toThrow(SnapshotDamagedError)
  })
})

describe('merge rules', () => {
  it('takes records missing locally or newer by updatedAt', () => {
    const local = new Map([
      ['a', memory('a', 5)],
      ['b', memory('b', 5)],
    ])
    const picked = newerRecords(local, [memory('a', 4), memory('b', 6), memory('c', 1)])
    expect(picked.map((m) => `${m.id}${m.updatedAt}`)).toEqual(['b6', 'c1'])
  })

  it('adds missing messages, replaces existing ones only when their conversation came from the remote, and keeps local Blobs', () => {
    const blob = new Blob([bytes])
    const local = new Map<string, Message>([
      ['m1', msg('m1', 'c1', { content: 'local' })],
      ['m2', msg('m2', 'c2', { content: 'local', attachments: [{ id: 'a1', kind: 'image', name: 'x', mimeType: 'image/jpeg', size: 4, blob }] })],
      ['m3', msg('m3', 'c2', { status: 'streaming' })],
    ])
    const remote: SnapshotMessage[] = [
      { ...msg('m1', 'c1', { content: 'remote' }) },
      {
        ...msg('m2', 'c2', { content: 'remote' }),
        attachments: [
          { id: 'a1', kind: 'image', name: 'x', mimeType: 'image/jpeg', size: 4 },
          { id: 'a2', kind: 'image', name: 'y', mimeType: 'image/jpeg', size: 4 },
          { id: 'a3', kind: 'image', name: 'never uploaded', mimeType: 'image/jpeg', size: 4 },
        ],
      },
      { ...msg('m3', 'c2', { content: 'remote' }) },
      { ...msg('m4', 'c1'), images: [{ id: 'i1', mimeType: 'image/png' }] },
    ]
    const { put, pending } = planMessages(local, remote, new Set(['c2']), { a1: 1, a2: 1, i1: 3 })
    expect(put.map((m) => m.id)).toEqual(['m2', 'm4'])
    expect(put[0]!.content).toBe('remote')
    expect(put[0]!.attachments!.map((a) => a.id)).toEqual(['a1'])
    expect(put[0]!.attachments![0]!.blob).toBe(blob)
    expect(pending.map((p) => [p.messageId, p.kind, p.meta.id, p.index, p.parts])).toEqual([
      ['m2', 'attachment', 'a2', 1, 1],
      ['m4', 'image', 'i1', 0, 3],
    ])
  })

  it("applies settings: 'remote' lets the backup win, 'fill' only fills gaps; the lock and sync config never change", async () => {
    const lock = { pinHash: 'h', salt: 's', iterations: 1, autoLockMinutes: 1 }
    const sync = { enabled: true, code: 'C'.repeat(26), deviceId: 'd', since: 1 }
    await updateSettings({ keys: { openai: 'local' }, theme: 'light', lock, sync, onboarded: false })
    const incoming = snapshot({ settings: { keys: { openai: 'remote', xai: 'xai-remote' }, theme: 'dark', defaultModelKey: 'xai:grok' } })

    await applySnapshot(incoming, { settings: 'fill' })
    let s = await getSettings()
    expect(s.keys).toEqual({ openai: 'local', xai: 'xai-remote' })
    expect(s.theme).toBe('light')
    expect(s.defaultModelKey).toBe('xai:grok')

    await applySnapshot(incoming, { settings: 'remote' })
    s = await getSettings()
    expect(s.keys).toEqual({ openai: 'remote', xai: 'xai-remote' })
    expect(s.theme).toBe('dark')
    expect(s.lock).toEqual(lock)
    expect(s.sync).toEqual(sync)
    expect(s.onboarded).toBe(false)
  })

  it('merges records into the database in one go', async () => {
    await db.conversations.bulkPut([conv('c1', 10, 'mine'), conv('c2', 1, 'old')])
    await db.messages.put(msg('m1', 'c1'))
    const result = await applySnapshot(
      snapshot({
        conversations: [conv('c1', 5, 'stale'), conv('c2', 2, 'newer'), conv('c3', 1, 'new')],
        messages: [msg('m1', 'c1', { content: 'stale' }) as SnapshotMessage, msg('m9', 'c3') as SnapshotMessage],
        memories: [memory('mem', 1)],
      }),
      { settings: 'fill' },
    )
    expect(result).toMatchObject({ conversations: 2, messages: 1, memories: 1 })
    expect((await db.conversations.get('c1'))!.title).toBe('mine')
    expect((await db.conversations.get('c2'))!.title).toBe('newer')
    expect((await db.messages.get('m1'))!.content).toBe('text m1')
    expect(await db.messages.get('m9')).toBeTruthy()
  })
})

it('puts downloaded attachments back in their original position', async () => {
  await db.messages.put(msg('m1', 'c1', { attachments: [{ id: 'a2', kind: 'image', name: 'b', mimeType: 'image/jpeg', size: 1, blob: new Blob(['b']) }] }))
  const p: PendingAttachment = { messageId: 'm1', kind: 'attachment', meta: { id: 'a1', kind: 'image', name: 'a', mimeType: 'image/jpeg', size: 4 }, index: 0, parts: 1 }
  await attachDownloaded(p, new Blob([bytes], { type: 'image/jpeg' }))
  await attachDownloaded(p, new Blob([bytes], { type: 'image/jpeg' }))
  const m = (await db.messages.get('m1'))!
  expect(m.attachments!.map((a) => a.id)).toEqual(['a1', 'a2'])
  expect(new Uint8Array(await m.attachments![0]!.blob.arrayBuffer())).toEqual(bytes)
  await attachDownloaded({ ...p, messageId: 'gone' }, new Blob())
})
