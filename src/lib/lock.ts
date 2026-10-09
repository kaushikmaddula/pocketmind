import type { LockSettings } from './types'

export const PIN_MIN_LENGTH = 4
export const PIN_MAX_LENGTH = 6
export const PIN_ITERATIONS = 200_000
export const DEFAULT_AUTO_LOCK_MINUTES = 1

/** Wrong PINs allowed before the first cooldown. */
export const FREE_ATTEMPTS = 5
export const BASE_COOLDOWN_MS = 30_000
export const MAX_COOLDOWN_MS = 60 * 60_000

/**
 * `LockSettings` plus the PIN's digit count, so the lock screen can auto-submit at the right length.
 * Older/foreign locks without it fall back to a manual "OK" key.
 */
export interface StoredLock extends LockSettings {
  pinLength?: number
}

export type PinHash = Pick<LockSettings, 'pinHash' | 'salt' | 'iterations'>

export function isValidPin(pin: string): boolean {
  return /^\d+$/.test(pin) && pin.length >= PIN_MIN_LENGTH && pin.length <= PIN_MAX_LENGTH
}

export function pinLengthOf(lock: LockSettings | undefined): number | undefined {
  const n = (lock as StoredLock | undefined)?.pinLength
  return typeof n === 'number' && n >= PIN_MIN_LENGTH && n <= PIN_MAX_LENGTH ? n : undefined
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const s = atob(value)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256)
  return new Uint8Array(bits)
}

/** PBKDF2-SHA256 with a fresh random 16-byte salt. */
export async function hashPin(pin: string): Promise<PinHash> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derive(pin, salt, PIN_ITERATIONS)
  return { pinHash: toBase64(hash), salt: toBase64(salt), iterations: PIN_ITERATIONS }
}

/** Builds the value stored in `settings.lock`. */
export async function createLock(pin: string, autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES): Promise<StoredLock> {
  return { ...(await hashPin(pin)), autoLockMinutes, pinLength: pin.length }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

/** Never throws: malformed lock data simply fails to verify. */
export async function verifyPin(pin: string, lock: PinHash): Promise<boolean> {
  try {
    const iterations = lock.iterations > 0 ? lock.iterations : PIN_ITERATIONS
    const actual = await derive(pin, fromBase64(lock.salt), iterations)
    return constantTimeEqual(actual, fromBase64(lock.pinHash))
  } catch {
    return false
  }
}

/** Lock when the app comes back after being hidden for at least `minutes` (0 = always). */
export function shouldAutoLock(hiddenAt: number, now: number, minutes: number): boolean {
  const elapsed = now - hiddenAt
  return elapsed < 0 || elapsed >= Math.max(0, minutes) * 60_000
}

export interface LockAttempts {
  /** consecutive wrong PINs */
  failures: number
  /** ms epoch until which entry is blocked; 0 = none */
  cooldownUntil: number
}

export const NO_ATTEMPTS: LockAttempts = { failures: 0, cooldownUntil: 0 }

/** 0 for the first few failures, then 30s doubling per further failure (capped). */
export function cooldownForFailures(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0
  return Math.min(BASE_COOLDOWN_MS * 2 ** (failures - FREE_ATTEMPTS), MAX_COOLDOWN_MS)
}

export function recordFailure(state: LockAttempts, now: number): LockAttempts {
  const failures = state.failures + 1
  const ms = cooldownForFailures(failures)
  return { failures, cooldownUntil: ms ? now + ms : 0 }
}

/** Capped at the cooldown's own length so a clock moved backwards can't block entry for longer. */
export function cooldownRemaining(state: LockAttempts, now: number): number {
  return Math.max(0, Math.min(state.cooldownUntil - now, cooldownForFailures(state.failures)))
}

export function attemptsLeft(state: LockAttempts): number {
  return Math.max(0, FREE_ATTEMPTS - state.failures)
}

export const ATTEMPTS_STORAGE_KEY = 'pocketmind.lock.attempts'

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function defaultStore(): KeyValueStore | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function loadAttempts(store: KeyValueStore | undefined = defaultStore()): LockAttempts {
  try {
    const raw: unknown = JSON.parse(store?.getItem(ATTEMPTS_STORAGE_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object') return NO_ATTEMPTS
    const { failures, cooldownUntil } = raw as Partial<LockAttempts>
    return {
      failures: typeof failures === 'number' && failures > 0 ? Math.floor(failures) : 0,
      cooldownUntil: typeof cooldownUntil === 'number' && cooldownUntil > 0 ? cooldownUntil : 0,
    }
  } catch {
    return NO_ATTEMPTS
  }
}

export function saveAttempts(state: LockAttempts, store: KeyValueStore | undefined = defaultStore()): void {
  try {
    if (state.failures <= 0) store?.removeItem(ATTEMPTS_STORAGE_KEY)
    else store?.setItem(ATTEMPTS_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // storage unavailable (private mode quota) — throttling just won't survive a reload
  }
}

export function clearAttempts(store: KeyValueStore | undefined = defaultStore()): void {
  saveAttempts(NO_ATTEMPTS, store)
}
