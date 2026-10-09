import { describe, expect, it } from 'vitest'
import {
  ATTEMPTS_STORAGE_KEY,
  attemptsLeft,
  BASE_COOLDOWN_MS,
  clearAttempts,
  cooldownForFailures,
  cooldownRemaining,
  createLock,
  hashPin,
  isValidPin,
  loadAttempts,
  MAX_COOLDOWN_MS,
  NO_ATTEMPTS,
  PIN_ITERATIONS,
  pinLengthOf,
  recordFailure,
  saveAttempts,
  shouldAutoLock,
  verifyPin,
  type LockAttempts,
} from '../lock'

function memoryStore() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

describe('isValidPin', () => {
  it('accepts 4–6 digits only', () => {
    expect(isValidPin('1234')).toBe(true)
    expect(isValidPin('123456')).toBe(true)
    expect(isValidPin('123')).toBe(false)
    expect(isValidPin('1234567')).toBe(false)
    expect(isValidPin('12a4')).toBe(false)
    expect(isValidPin(' 1234')).toBe(false)
  })
})

describe('hashPin / verifyPin', () => {
  it('hashes with PBKDF2 and a random 16-byte salt', async () => {
    const a = await hashPin('2580')
    const b = await hashPin('2580')
    expect(a.iterations).toBe(PIN_ITERATIONS)
    expect(atob(a.salt)).toHaveLength(16)
    expect(atob(a.pinHash)).toHaveLength(32)
    expect(a.salt).not.toBe(b.salt)
    expect(a.pinHash).not.toBe(b.pinHash)
    expect(a.pinHash).not.toContain('2580')
  })

  it('verifies the right PIN and rejects others', async () => {
    const lock = await hashPin('904213')
    expect(await verifyPin('904213', lock)).toBe(true)
    expect(await verifyPin('904214', lock)).toBe(false)
    expect(await verifyPin('9042', lock)).toBe(false)
    expect(await verifyPin('', lock)).toBe(false)
  })

  it('honours the stored iteration count', async () => {
    const lock = { ...(await hashPin('1111')), iterations: 1000 }
    expect(await verifyPin('1111', lock)).toBe(false)
  })

  it('never throws on malformed lock data', async () => {
    expect(await verifyPin('1234', { pinHash: '%%%', salt: '***', iterations: 1 })).toBe(false)
  })

  it('createLock stores the PIN length and auto-lock delay', async () => {
    const lock = await createLock('12345', 5)
    expect(lock.autoLockMinutes).toBe(5)
    expect(pinLengthOf(lock)).toBe(5)
    expect(await verifyPin('12345', lock)).toBe(true)
    const { pinLength: _pinLength, ...legacy } = lock
    expect(pinLengthOf(legacy)).toBeUndefined()
    expect((await createLock('1234')).autoLockMinutes).toBe(1)
  })
})

describe('shouldAutoLock', () => {
  it('locks after the delay, always for 0, and on clock skew', () => {
    expect(shouldAutoLock(0, 59_999, 1)).toBe(false)
    expect(shouldAutoLock(0, 60_000, 1)).toBe(true)
    expect(shouldAutoLock(1000, 1000, 0)).toBe(true)
    expect(shouldAutoLock(5000, 1000, 15)).toBe(true)
  })
})

describe('cooldown', () => {
  it('allows 4 free failures, then 30s doubling, capped', () => {
    expect([1, 2, 3, 4].map(cooldownForFailures)).toEqual([0, 0, 0, 0])
    expect(cooldownForFailures(5)).toBe(BASE_COOLDOWN_MS)
    expect(cooldownForFailures(6)).toBe(BASE_COOLDOWN_MS * 2)
    expect(cooldownForFailures(7)).toBe(BASE_COOLDOWN_MS * 4)
    expect(cooldownForFailures(50)).toBe(MAX_COOLDOWN_MS)
  })

  it('records failures and computes the remaining wait', () => {
    let state: LockAttempts = NO_ATTEMPTS
    for (let i = 0; i < 4; i++) state = recordFailure(state, 1000)
    expect(state).toEqual({ failures: 4, cooldownUntil: 0 })
    expect(attemptsLeft(state)).toBe(1)
    expect(cooldownRemaining(state, 1000)).toBe(0)

    state = recordFailure(state, 1000)
    expect(state.cooldownUntil).toBe(1000 + 30_000)
    expect(cooldownRemaining(state, 11_000)).toBe(20_000)
    expect(cooldownRemaining(state, 31_000)).toBe(0)

    state = recordFailure(state, 40_000)
    expect(cooldownRemaining(state, 40_000)).toBe(60_000)
  })

  it('never waits longer than the cooldown itself (clock moved back)', () => {
    const state = recordFailure({ failures: 4, cooldownUntil: 0 }, 1_000_000)
    expect(cooldownRemaining(state, 0)).toBe(BASE_COOLDOWN_MS)
  })
})

describe('attempt persistence', () => {
  it('round-trips and clears', () => {
    const store = memoryStore()
    expect(loadAttempts(store)).toEqual(NO_ATTEMPTS)
    saveAttempts({ failures: 6, cooldownUntil: 123 }, store)
    expect(loadAttempts(store)).toEqual({ failures: 6, cooldownUntil: 123 })
    clearAttempts(store)
    expect(store.map.has(ATTEMPTS_STORAGE_KEY)).toBe(false)
  })

  it('ignores malformed data', () => {
    const store = memoryStore()
    store.setItem(ATTEMPTS_STORAGE_KEY, '{nope')
    expect(loadAttempts(store)).toEqual(NO_ATTEMPTS)
    store.setItem(ATTEMPTS_STORAGE_KEY, JSON.stringify({ failures: 'x', cooldownUntil: -5 }))
    expect(loadAttempts(store)).toEqual(NO_ATTEMPTS)
  })

  it('uses localStorage by default', () => {
    saveAttempts({ failures: 2, cooldownUntil: 0 })
    expect(loadAttempts()).toEqual({ failures: 2, cooldownUntil: 0 })
    clearAttempts()
    expect(localStorage.getItem(ATTEMPTS_STORAGE_KEY)).toBeNull()
  })
})
