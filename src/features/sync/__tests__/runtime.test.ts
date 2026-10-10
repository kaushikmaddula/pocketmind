import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { updateSettings } from '@/lib/settings'
import { freshState } from '@/lib/sync/state'
import * as engine from '@/lib/sync/engine'
import { startSync } from '../runtime'

const state = freshState('id')

vi.mock('@/lib/sync/engine', () => ({
  checkRemote: vi.fn(async () => 'unchanged'),
  pushSnapshot: vi.fn(async () => 'pushed'),
  downloadPending: vi.fn(async () => ({ done: 0, failed: 0 })),
  hasPendingDownloads: () => false,
  identityFor: vi.fn(async () => ({ syncId: 'id' })),
  getState: () => state,
}))
vi.mock('@/lib/catalog/autoRefresh', () => ({
  runWhenIdle: (task: () => void) => {
    task()
    return () => undefined
  },
}))

const push = vi.mocked(engine.pushSnapshot)
let stop: () => void

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  await Promise.all(db.tables.map((t) => t.clear()))
  Object.assign(state, freshState('id'))
  await updateSettings({ sync: { enabled: true, code: 'C'.repeat(26), deviceId: 'd', since: 1 } })
  push.mockClear()
  vi.mocked(engine.checkRemote).mockClear()
  stop = startSync()
  await vi.waitFor(() => expect(engine.checkRemote).toHaveBeenCalledTimes(1))
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('startSync', () => {
  it('uploads 20 s after a change to synced data', async () => {
    await db.memories.put({ id: 'm', text: 'Vegetarian', source: 'manual', createdAt: 1, updatedAt: 1 })
    await settle(19_000)
    expect(push).not.toHaveBeenCalled()
    await settle(1_000)
    expect(push).toHaveBeenCalledTimes(1)
    expect(state.dirty).toBe(false)
  })

  it('ignores the model catalog and device-local settings (sync config, app lock)', async () => {
    await db.models.put({ key: 'k', provider: 'openai', id: 'x', name: 'X', inputModalities: ['text'], outputModalities: ['text'], supportsReasoning: false, supportsTools: false, kind: 'chat' })
    await db.meta.put({ id: 'catalog', fetchedAt: 1, keysFingerprint: 'f' })
    await updateSettings({ sync: { enabled: true, code: 'C'.repeat(26), deviceId: 'd', since: 2 } })
    await updateSettings({ lock: { pinHash: 'h', salt: 's', iterations: 1, autoLockMinutes: 1 } })
    await settle(60_000)
    expect(push).not.toHaveBeenCalled()

    await updateSettings({ theme: 'dark' })
    await settle(20_000)
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('flushes when the app goes to the background', async () => {
    await db.conversations.put({ id: 'c', title: 't', modelKey: 'k', memoryEnabled: true, createdAt: 1, updatedAt: 1 })
    expect(state.dirty).toBe(true)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    await settle(0)
    expect(push).toHaveBeenCalledTimes(1)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  })

  it('stops listening when stopped', async () => {
    stop()
    await db.prompts.put({ id: 'p', title: 't', text: 'x', createdAt: 1, updatedAt: 1 })
    await settle(60_000)
    expect(push).not.toHaveBeenCalled()
  })
})
