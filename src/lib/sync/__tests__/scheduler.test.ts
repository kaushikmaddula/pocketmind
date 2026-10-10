import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canPut, HARD_CAP, monthKey, nextAutoPushAt, putsThisMonth, startOfNextMonth } from '../budget'
import type { PushOutcome } from '../engine'
import { BACKOFF_MS, BUSY_RETRY_MS, DEBOUNCE_MS, SyncScheduler } from '../scheduler'

const MIN = 60_000
const START = new Date(2026, 9, 10, 12, 0, 0).getTime()

describe('budget', () => {
  it('counts writes per local calendar month', () => {
    expect(monthKey(START)).toBe('2026-10')
    expect(putsThisMonth({ month: '2026-10', puts: 12 }, START)).toBe(12)
    expect(putsThisMonth({ month: '2026-09', puts: 1999 }, START)).toBe(0)
    expect(startOfNextMonth(START)).toBe(new Date(2026, 10, 1).getTime())
  })

  it('spaces uploads by 3 min, then 20 min, then once a day, then not at all', () => {
    expect(nextAutoPushAt(0, undefined, START)).toBe(START)
    expect(nextAutoPushAt(999, START, START)).toBe(START + 3 * MIN)
    expect(nextAutoPushAt(1000, START, START)).toBe(START + 20 * MIN)
    expect(nextAutoPushAt(1599, START, START)).toBe(START + 20 * MIN)
    expect(nextAutoPushAt(1600, START, START)).toBe(START + 24 * 60 * MIN)
    expect(nextAutoPushAt(HARD_CAP, START, START)).toBe(startOfNextMonth(START))
    expect(canPut(HARD_CAP - 1)).toBe(true)
    expect(canPut(HARD_CAP - 1, 2)).toBe(false)
  })
})

describe('SyncScheduler', () => {
  let puts = 0
  let lastPushAt: number | undefined
  let busy = false
  let outcome: PushOutcome | Error = 'pushed'
  let dirtyFlags: boolean[]
  let push: ReturnType<typeof vi.fn<() => Promise<PushOutcome>>>
  let scheduler: SyncScheduler

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START)
    puts = 0
    lastPushAt = undefined
    busy = false
    outcome = 'pushed'
    dirtyFlags = []
    push = vi.fn(async () => {
      if (outcome instanceof Error) throw outcome
      if (outcome === 'pushed') {
        puts++
        lastPushAt = Date.now()
      }
      return outcome
    })
    scheduler = new SyncScheduler({
      push,
      budget: () => ({ puts, lastPushAt }),
      setDirty: (d) => dirtyFlags.push(d),
      isBusy: () => busy,
    })
    scheduler.start(false)
  })
  afterEach(() => {
    scheduler.stop()
    vi.useRealTimers()
  })

  it('never uploads when nothing changed', async () => {
    await vi.advanceTimersByTimeAsync(24 * 60 * MIN)
    scheduler.flush()
    await vi.advanceTimersByTimeAsync(MIN)
    expect(push).not.toHaveBeenCalled()
  })

  it('waits 20 s after the last change', async () => {
    scheduler.markDirty()
    expect(dirtyFlags).toEqual([true])
    await vi.advanceTimersByTimeAsync(15_000)
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1)
    expect(push).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(push).toHaveBeenCalledTimes(1)
    expect(dirtyFlags).toEqual([true, false])
    expect(scheduler.isDirty).toBe(false)
  })

  it('spaces automatic uploads 3 min apart under 1,000 writes', async () => {
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(push).toHaveBeenCalledTimes(1)
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(3 * MIN - 1)
    expect(push).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('slows to 20 min from 1,000 writes and to once a day from 1,600', async () => {
    puts = 1200
    lastPushAt = START
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(20 * MIN - 1)
    expect(push).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(push).toHaveBeenCalledTimes(1)

    puts = 1700
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(24 * 60 * MIN - 1)
    expect(push).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('stops automatic uploads at the hard cap until next month', async () => {
    puts = HARD_CAP
    lastPushAt = START
    scheduler.markDirty()
    scheduler.flush()
    await vi.advanceTimersByTimeAsync(startOfNextMonth(START) - START - MIN)
    expect(push).not.toHaveBeenCalled()
    puts = 0 // new month
    await vi.advanceTimersByTimeAsync(2 * 60 * MIN)
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('flushes right away when the app is hidden, but still within the budget spacing', async () => {
    scheduler.markDirty()
    scheduler.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(push).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(MIN)
    scheduler.markDirty()
    scheduler.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(push).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2 * MIN)
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('waits while a reply is streaming', async () => {
    busy = true
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 3 * BUSY_RETRY_MS)
    expect(push).not.toHaveBeenCalled()
    busy = false
    await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS)
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('stays dirty when something changed during the upload', async () => {
    let release!: () => void
    push.mockImplementationOnce(
      () =>
        new Promise<PushOutcome>((resolve) => {
          release = () => resolve('pushed')
        }),
    )
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    scheduler.markDirty()
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(scheduler.isDirty).toBe(true)
    await vi.advanceTimersByTimeAsync(3 * MIN)
    expect(push).toHaveBeenCalledTimes(2)
    expect(scheduler.isDirty).toBe(false)
  })

  it('backs off after failures', async () => {
    outcome = new Error('offline')
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(push).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]! - 1)
    expect(push).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(push).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[1]!)
    expect(push).toHaveBeenCalledTimes(3)
    outcome = 'pushed'
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[2]!)
    expect(push).toHaveBeenCalledTimes(4)
    expect(scheduler.isDirty).toBe(false)
  })

  it('resumes after a reload when the dirty flag was persisted', async () => {
    scheduler.stop()
    scheduler = new SyncScheduler({ push, budget: () => ({ puts, lastPushAt }), setDirty: () => undefined })
    scheduler.start(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('stops when sync was turned off', async () => {
    outcome = 'off'
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    scheduler.markDirty()
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(push).toHaveBeenCalledTimes(1)
  })
})
