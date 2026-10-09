import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { jsonResponse, mockFetch } from '@/lib/providers/__tests__/helpers'
import { updateSettings } from '@/lib/settings'
import { BUSY_RECHECK_MS, IDLE_TIMEOUT_MS, LAUNCH_DELAY_MS, MAX_DEFER_MS, refreshIfStale, runWhenIdle } from '../autoRefresh'
import { fingerprintKeys } from '../fingerprint'
import { resetPublicCatalogCache } from '../publicCatalog'

describe('runWhenIdle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('waits until 2 s after launch, then for an idle callback', () => {
    const idle: { cb: () => void; timeout?: number }[] = []
    vi.stubGlobal('requestIdleCallback', (cb: () => void, opts?: { timeout?: number }) => idle.push({ cb, timeout: opts?.timeout }))
    const task = vi.fn()
    runWhenIdle(task, { sinceLaunchMs: 500, isBusy: () => false })
    vi.advanceTimersByTime(LAUNCH_DELAY_MS - 500 - 1)
    expect(idle).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(idle).toEqual([{ cb: expect.any(Function), timeout: IDLE_TIMEOUT_MS }])
    expect(task).not.toHaveBeenCalled()
    idle[0]!.cb()
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('falls back to a timer without requestIdleCallback and runs right away long after launch', () => {
    const task = vi.fn()
    runWhenIdle(task, { sinceLaunchMs: 60_000, isBusy: () => false })
    vi.advanceTimersByTime(0)
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('holds off while a chat is streaming, but not forever', () => {
    let busy = true
    const task = vi.fn()
    runWhenIdle(task, { sinceLaunchMs: LAUNCH_DELAY_MS, isBusy: () => busy })
    vi.advanceTimersByTime(BUSY_RECHECK_MS * 3)
    expect(task).not.toHaveBeenCalled()
    busy = false
    vi.advanceTimersByTime(BUSY_RECHECK_MS)
    expect(task).toHaveBeenCalledTimes(1)

    const stuck = vi.fn()
    runWhenIdle(stuck, { sinceLaunchMs: LAUNCH_DELAY_MS, isBusy: () => true })
    vi.advanceTimersByTime(MAX_DEFER_MS + BUSY_RECHECK_MS)
    expect(stuck).toHaveBeenCalledTimes(1)
  })

  it('can be cancelled', () => {
    const task = vi.fn()
    const cancel = runWhenIdle(task, { sinceLaunchMs: 0, isBusy: () => false })
    cancel()
    vi.advanceTimersByTime(LAUNCH_DELAY_MS * 2)
    expect(task).not.toHaveBeenCalled()
  })
})

describe('refreshIfStale', () => {
  const keys = { openai: 'sk-test-idle-0123456789' }

  beforeEach(async () => {
    resetPublicCatalogCache()
    await db.models.clear()
    await db.meta.clear()
    await updateSettings({ keys })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const handler = (url: string) =>
    url === 'https://api.openai.com/v1/models' ? jsonResponse({ data: [{ id: 'gpt-4o-mini', created: 1 }] }) : jsonResponse({ data: [] })

  it('re-checks staleness when it finally runs', async () => {
    await db.meta.put({ id: 'catalog', fetchedAt: Date.now(), keysFingerprint: fingerprintKeys(keys) })
    const calls = mockFetch(handler)
    await refreshIfStale()
    expect(calls).toHaveLength(0)
    await db.meta.put({ id: 'catalog', fetchedAt: 0, keysFingerprint: fingerprintKeys(keys) })
    await refreshIfStale()
    expect(calls.filter((c) => c.url === 'https://api.openai.com/v1/models')).toHaveLength(1)
    expect(await db.models.get('openai:gpt-4o-mini')).toBeDefined()
  })
})
