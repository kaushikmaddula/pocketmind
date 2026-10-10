// @vitest-environment node
// End to end: engine → real /api/sync handler → in-memory Blob store. Node's Blob survives fake-indexeddb.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../api/sync'
import { db, deleteConversation } from '@/lib/db'
import { getSettings, updateSettings } from '@/lib/settings'
import type { Conversation, Message } from '@/lib/types'
import { setSyncFetch } from '../api'
import { HARD_CAP, monthKey } from '../budget'
import { formatRecoveryCode } from '../code'
import { syncIdFor } from '../crypto'
import { checkRemote, getState, pushSnapshot, resetEngineForTests, restoreFromCode, turnOff, turnOn } from '../engine'
import type { SyncProgress } from '../state'
import { calls, faults, resetStore, store } from './fakeBlob'

vi.mock('@vercel/blob', async () => (await import('./fakeBlob')).fakeBlobModule)

const storage = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, String(v)),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
})

let clock = new Date(2026, 9, 10, 9).getTime()
const advance = (ms: number) => (clock += ms)

beforeEach(async () => {
  clock += 3_600_000 // also lets the handler's one-minute registry cache expire between tests
  vi.spyOn(Date, 'now').mockImplementation(() => ++clock)
  resetStore()
  await switchTo()
  setSyncFetch((url, init) => handler.fetch(new Request(`https://pm.test${url}`, init)))
})
afterEach(() => {
  setSyncFetch(undefined)
  vi.restoreAllMocks()
})

// --- simulated installs: one IndexedDB + localStorage, swapped wholesale ------------------------

interface Device {
  rows: Record<string, unknown[]>
  storage: [string, string][]
}

async function saveDevice(): Promise<Device> {
  const rows: Record<string, unknown[]> = {}
  for (const t of db.tables) rows[t.name] = await t.toArray()
  return { rows, storage: [...storage] }
}

async function switchTo(device?: Device) {
  await Promise.all(db.tables.map((t) => t.clear()))
  storage.clear()
  if (device) {
    for (const [name, rows] of Object.entries(device.rows)) await db.table(name).bulkPut(rows)
    for (const [k, v] of device.storage) storage.set(k, v)
  }
  resetEngineForTests()
}

const UUID_A = '11111111-1111-4111-8111-111111111111'
const UUID_I = '22222222-2222-4222-8222-222222222222'
const photo = new Uint8Array([255, 216, 255, 224, 1, 2, 3, 4, 5])
const conv = (id: string, title: string, updatedAt = 100): Conversation => ({ id, title, modelKey: 'openrouter:x', memoryEnabled: true, createdAt: 1, updatedAt })

async function seed() {
  await db.conversations.put(conv('c1', 'Trip to Goa'))
  const messages: Message[] = [
    {
      id: 'm1',
      conversationId: 'c1',
      role: 'user',
      content: 'Where should we eat?',
      status: 'done',
      createdAt: 1,
      attachments: [{ id: UUID_A, kind: 'image', name: 'beach.jpg', mimeType: 'image/jpeg', size: photo.length, blob: new Blob([photo], { type: 'image/jpeg' }) }],
    },
    {
      id: 'm2',
      conversationId: 'c1',
      role: 'assistant',
      content: 'Try the fish thali.',
      status: 'done',
      createdAt: 2,
      images: [{ id: UUID_I, mimeType: 'image/png', blob: new Blob([photo.slice(0, 4)], { type: 'image/png' }) }],
    },
  ]
  await db.messages.bulkPut(messages)
  await db.memories.put({ id: 'mem1', text: 'Vegetarian', source: 'manual', createdAt: 1, updatedAt: 1 })
  await db.prompts.put({ id: 'p1', title: 'Summarize', text: 'Summarize this', createdAt: 1, updatedAt: 1 })
  await updateSettings({
    keys: { openrouter: 'sk-or-v1-supersecret' },
    onboarded: true,
    theme: 'dark',
    lock: { pinHash: 'h', salt: 's', iterations: 1, autoLockMinutes: 1 },
  })
}

const syncObjects = () => [...store.keys()].filter((k) => k.startsWith('sync/'))
const latin1 = (b: Uint8Array) => Array.from(b, (x) => String.fromCharCode(x)).join('')

describe('cloud backup', () => {
  it('uploads only ciphertext, skips unchanged data, and restores everything on a fresh install', async () => {
    await seed()
    const { code } = await turnOn()
    const id = await syncIdFor(code)
    expect(await pushSnapshot({ manual: true })).toBe('pushed')

    expect(syncObjects().sort()).toEqual([`sync/${id}/att/${UUID_A}`, `sync/${id}/att/${UUID_I}`, `sync/${id}/snapshot.0`])
    for (const key of syncObjects()) {
      const text = latin1(store.get(key)!.bytes)
      for (const secret of ['Trip to Goa', 'sk-or-v1-supersecret', 'Vegetarian', code]) expect(text).not.toContain(secret)
    }
    expect(getState(id).puts).toBe(3)

    // nothing changed: no upload at all
    const puts = calls.put
    expect(await pushSnapshot({ manual: true })).toBe('unchanged')
    expect(calls.put).toBe(puts)
    const deviceA = (await getSettings()).sync!.deviceId

    // --- a fresh install ---
    await switchTo()
    const progress: SyncProgress[] = []
    const result = await restoreFromCode(formatRecoveryCode(code).toLowerCase(), { settings: 'remote', onProgress: (p) => progress.push(p) })
    expect(result).toMatchObject({ conversations: 1, messages: 2, memories: 1, prompts: 1, attachments: 2, failedAttachments: 0 })
    expect(progress.map((p) => p.label)).toContain('Downloading attachments')

    expect((await db.conversations.get('c1'))!.title).toBe('Trip to Goa')
    const m1 = (await db.messages.get('m1'))!
    expect(m1.attachments).toHaveLength(1)
    expect(m1.attachments![0]).toMatchObject({ id: UUID_A, name: 'beach.jpg', mimeType: 'image/jpeg' })
    expect(new Uint8Array(await m1.attachments![0]!.blob.arrayBuffer())).toEqual(photo)
    expect(m1.attachments![0]!.blob.type).toBe('image/jpeg')
    const m2 = (await db.messages.get('m2'))!
    expect(new Uint8Array(await m2.images![0]!.blob.arrayBuffer())).toEqual(photo.slice(0, 4))
    expect(await db.memories.count()).toBe(1)
    expect(await db.prompts.count()).toBe(1)

    const s = await getSettings()
    expect(s.keys).toEqual({ openrouter: 'sk-or-v1-supersecret' })
    expect(s.theme).toBe('dark')
    expect(s.lock).toBeUndefined()
    expect(s.sync).toMatchObject({ enabled: true, code })
    expect(s.sync!.deviceId).not.toBe(deviceA)
    // the write count follows the backup to the new install
    expect(getState(id).puts).toBeGreaterThanOrEqual(3)
    // restoring doesn't trigger a pointless re-upload
    expect(await pushSnapshot({ manual: true })).toBe('unchanged')
  })

  it('merges newer data from another install but never resurrects what this device deleted', async () => {
    await seed()
    const { code } = await turnOn()
    expect(await pushSnapshot({ manual: true })).toBe('pushed')
    const deviceA = await saveDevice()

    // install B restores, adds a chat and a memory, and uploads
    await switchTo()
    await restoreFromCode(code, { settings: 'remote' })
    await db.conversations.put(conv('c2', 'From the laptop', 500))
    await db.messages.put({ id: 'm9', conversationId: 'c2', role: 'user', content: 'hi', status: 'done', createdAt: 9 })
    await db.memories.put({ id: 'mem2', text: 'Lives in Pune', source: 'auto', createdAt: 5, updatedAt: 5 })
    advance(-30 * 60_000) // B's clock runs half an hour behind A's
    expect(await pushSnapshot({ manual: true })).toBe('pushed')
    advance(31 * 60_000)

    // back on A: the launch check merges B's additions
    await switchTo(deviceA)
    expect(await checkRemote()).toBe('merged')
    expect((await db.conversations.get('c2'))!.title).toBe('From the laptop')
    expect(await db.messages.get('m9')).toBeTruthy()
    expect(await db.memories.get('mem2')).toBeTruthy()
    expect((await db.messages.get('m1'))!.attachments![0]!.blob.size).toBe(photo.length)
    // the same snapshot isn't merged twice
    getState(await syncIdFor(code)).etag0 = undefined
    expect(await checkRemote()).toBe('seen')

    // A deletes that chat and uploads; its own snapshot must not bring it back
    await deleteConversation('c2')
    advance(5 * 60_000)
    expect(await pushSnapshot({ manual: true })).toBe('pushed')
    const st = getState(await syncIdFor(code))
    st.etag0 = undefined
    st.remoteAt = undefined
    expect(await checkRemote()).toBe('own')
    expect(await db.conversations.get('c2')).toBeUndefined()
  })

  it('splits large snapshots and keeps the previous one readable when an upload is cut off', async () => {
    const randomText = () => {
      const raw = new Uint8Array(3_900_000)
      for (let i = 0; i < raw.length; i += 65536) crypto.getRandomValues(raw.subarray(i, i + 65536))
      return Buffer.from(raw).toString('base64')
    }
    await seed()
    const first = randomText()
    await db.messages.put({ id: 'big', conversationId: 'c1', role: 'user', content: first, status: 'done', createdAt: 3 })
    const { code } = await turnOn()
    const id = await syncIdFor(code)
    expect(await pushSnapshot({ manual: true })).toBe('pushed')
    expect(syncObjects().filter((k) => k.includes('/snapshot.')).sort()).toEqual([`sync/${id}/snapshot.0`, `sync/${id}/snapshot.8`])
    for (const k of syncObjects()) expect(store.get(k)!.bytes.length).toBeLessThanOrEqual(3.5 * 1024 * 1024)

    // the next push writes the other bank, then dies before part 0
    await db.messages.update('big', { content: randomText() })
    faults.putPathSuffix = '/snapshot.0'
    await expect(pushSnapshot({ manual: true })).rejects.toThrow()
    expect(store.has(`sync/${id}/snapshot.1`)).toBe(true)

    await switchTo()
    await restoreFromCode(code, { settings: 'remote' })
    expect((await db.messages.get('big'))!.content).toBe(first)
  })

  it('stays within the monthly write budget', async () => {
    await seed()
    const { code } = await turnOn()
    expect(await pushSnapshot({ manual: true })).toBe('pushed')
    await db.memories.put({ id: 'mem3', text: 'New', source: 'manual', createdAt: 1, updatedAt: 1 })
    // automatic uploads wait 3 minutes after the last one
    expect(await pushSnapshot()).toBe('not-due')
    const st = getState(await syncIdFor(code))
    st.month = monthKey(Date.now())
    st.puts = HARD_CAP
    const puts = calls.put
    expect(await pushSnapshot({ manual: true })).toBe('paused')
    expect(calls.put).toBe(puts)
  })

  it('turning off keeps the code for later; deleting the cloud copy removes it and frees the claim', async () => {
    await seed()
    const { code, reused } = await turnOn()
    expect(reused).toBe(false)
    const id = await syncIdFor(code)
    await pushSnapshot({ manual: true })

    await turnOff({ deleteCloud: false })
    expect((await getSettings()).sync).toMatchObject({ enabled: false, code })
    expect(await pushSnapshot({ manual: true })).toBe('off')
    expect(await turnOn()).toEqual({ code, reused: true })

    await turnOff({ deleteCloud: true })
    expect((await getSettings()).sync).toBeUndefined()
    expect(syncObjects()).toEqual([])
    const registry = JSON.parse(new TextDecoder().decode(store.get('registry.json')!.bytes)) as { ids: Record<string, unknown> }
    expect(registry.ids[id]).toBeUndefined()
    expect((await turnOn()).code).not.toBe(code)
  })

  it('explains bad or unknown codes', async () => {
    await expect(restoreFromCode('not a code', { settings: 'remote' })).rejects.toThrow(/isn’t a recovery code/)
    await expect(restoreFromCode('7KQ2-M9XA-B3CD-EFGH-JKMN-PQRS-TV', { settings: 'remote' })).rejects.toThrow(/No backup found/)
    expect((await getSettings()).sync).toBeUndefined()
  })
})
