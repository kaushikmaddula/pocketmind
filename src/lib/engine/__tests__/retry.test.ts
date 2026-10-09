import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_RETRY_AFTER_MS, retryDelay, sleep, withRetry } from '../retry'

describe('retryDelay', () => {
  it('backs off ~600 ms then ~1800 ms with jitter, then gives up', () => {
    expect(retryDelay(0, new Error('x'), () => 0.5)).toBe(600)
    expect(retryDelay(1, new Error('x'), () => 0.5)).toBe(1800)
    expect(retryDelay(0, new Error('x'), () => 0)).toBe(450)
    expect(retryDelay(0, new Error('x'), () => 0.999)).toBeLessThanOrEqual(750)
    expect(retryDelay(2, new Error('x'))).toBeNull()
  })

  it('uses the provider’s Retry-After when it is short enough', () => {
    expect(retryDelay(0, { retryAfterMs: 2500 })).toBe(2500)
    expect(retryDelay(1, { retryAfterMs: 0 })).toBe(0)
    expect(retryDelay(0, { retryAfterMs: MAX_RETRY_AFTER_MS + 1 })).toBeNull()
    expect(retryDelay(0, { retryAfterMs: -5 }, () => 0.5)).toBe(600)
  })
})

describe('withRetry', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const failing = (times: number, value = 'ok') => {
    let calls = 0
    const fn = vi.fn(async () => {
      calls++
      if (calls <= times) throw new Error(`fail ${calls}`)
      return value
    })
    return fn
  }

  it('retries up to twice with backoff before succeeding', async () => {
    const fn = failing(2)
    const onRetry = vi.fn()
    const result = withRetry(fn, { received: () => false, isRetryable: () => true, onRetry, random: () => 0.5 })
    await vi.advanceTimersByTimeAsync(0)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(onRetry).toHaveBeenLastCalledWith(1, 600, expect.any(Error))
    await vi.advanceTimersByTimeAsync(599)
    expect(fn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(onRetry).toHaveBeenLastCalledWith(2, 1800, expect.any(Error))
    await vi.advanceTimersByTimeAsync(1800)
    await expect(result).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('throws the last error after the retries run out', async () => {
    const fn = failing(5)
    const result = withRetry(fn, { received: () => false, isRetryable: () => true, random: () => 0.5 })
    const caught = result.catch((e: Error) => e.message)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await caught).toBe('fail 3')
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('never retries non-retryable errors, partial output or a hidden app', async () => {
    for (const opts of [
      { received: () => false, isRetryable: () => false },
      { received: () => true, isRetryable: () => true },
      { received: () => false, isRetryable: () => true, canRetry: () => false },
    ]) {
      const fn = failing(1)
      await expect(withRetry(fn, opts)).rejects.toThrow('fail 1')
      expect(fn).toHaveBeenCalledTimes(1)
    }
  })

  it('stops waiting as soon as the reply is cancelled', async () => {
    const controller = new AbortController()
    const fn = failing(1)
    const result = withRetry(fn, { signal: controller.signal, received: () => false, isRetryable: () => true, random: () => 0.5 })
    const caught = result.catch((e: Error) => e.name)
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    expect(await caught).toBe('AbortError')
    await vi.advanceTimersByTimeAsync(5000)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('sleep', () => {
  it('rejects right away for an aborted signal', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(sleep(1000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})
