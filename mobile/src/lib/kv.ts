/**
 * Small synchronous key-value store for app preferences (theme, Brain URL, lock timing…).
 * Backed by expo-sqlite's localStorage polyfill on device; a plain Map in tests.
 * Secrets never go here — the Brain token lives in expo-secure-store (see lib/secrets.ts).
 */
import { useSyncExternalStore } from 'react'

interface Backend {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function memoryBackend(): Backend {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

let backend: Backend | null = null

function getBackend(): Backend {
  if (backend) return backend
  if (process.env.NODE_ENV === 'test') {
    backend = memoryBackend()
    return backend
  }
  try {
    // loaded lazily so unit tests never touch the native SQLite module
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('expo-sqlite/localStorage/install')
    backend = (globalThis as unknown as { localStorage: Backend }).localStorage
  } catch {
    backend = memoryBackend()
  }
  return backend
}

const listeners = new Map<string, Set<() => void>>()
/** parsed values are cached so useSyncExternalStore gets a stable snapshot */
const cache = new Map<string, unknown>()

export const kv = {
  get<T>(key: string, fallback: T): T {
    if (cache.has(key)) return cache.get(key) as T
    const raw = getBackend().getItem(key)
    let value: T = fallback
    if (raw != null) {
      try {
        value = JSON.parse(raw) as T
      } catch {
        value = fallback
      }
    }
    cache.set(key, value)
    return value
  },
  set<T>(key: string, value: T): void {
    cache.set(key, value)
    if (value === undefined) getBackend().removeItem(key)
    else getBackend().setItem(key, JSON.stringify(value))
    listeners.get(key)?.forEach((fn) => fn())
  },
  remove(key: string): void {
    cache.delete(key)
    getBackend().removeItem(key)
    listeners.get(key)?.forEach((fn) => fn())
  },
  subscribe(key: string, fn: () => void): () => void {
    let set = listeners.get(key)
    if (!set) listeners.set(key, (set = new Set()))
    set.add(fn)
    return () => void set.delete(fn)
  },
}

export function useKv<T>(key: string, fallback: T): [T, (value: T) => void] {
  const value = useSyncExternalStore(
    (cb) => kv.subscribe(key, cb),
    () => kv.get(key, fallback),
  )
  return [value, (next: T) => kv.set(key, next)]
}
