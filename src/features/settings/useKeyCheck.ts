import { useCallback, useRef, useState } from 'react'
import { validateKey } from '@/lib/providers'
import type { ProviderId } from '@/lib/types'

export type KeyStatus =
  | { state: 'idle' }
  | { state: 'checking'; key: string }
  | { state: 'valid'; key: string; creditsUsd?: number }
  | { state: 'invalid'; key: string; error: string }

const IDLE: KeyStatus = { state: 'idle' }

/** OpenRouter balances can go negative. */
export function formatCredits(usd: number): string {
  if (usd <= 0) return '$0.00'
  if (usd < 0.01) return '<$0.01'
  return `$${usd.toFixed(2)}`
}

/** Live key validation that ignores stale responses and never re-checks an unchanged key unless forced. */
export function useKeyCheck(provider: ProviderId) {
  const [status, setStatus] = useState<KeyStatus>(IDLE)
  const current = useRef<KeyStatus>(IDLE)
  const inflight = useRef<{ key: string; promise: Promise<KeyStatus> } | null>(null)

  const set = useCallback((s: KeyStatus) => {
    current.current = s
    setStatus(s)
  }, [])

  const reset = useCallback(() => {
    inflight.current = null
    set(IDLE)
  }, [set])

  const check = useCallback(
    (raw: string, { force = false } = {}): Promise<KeyStatus> => {
      const key = raw.trim()
      if (!key) {
        reset()
        return Promise.resolve(IDLE)
      }
      if (inflight.current?.key === key) return inflight.current.promise
      const prev = current.current
      if (!force && (prev.state === 'valid' || prev.state === 'invalid') && prev.key === key) return Promise.resolve(prev)

      set({ state: 'checking', key })
      const promise: Promise<KeyStatus> = validateKey(provider, key)
        .then((r): KeyStatus => (r.ok ? { state: 'valid', key, creditsUsd: r.creditsUsd } : { state: 'invalid', key, error: r.error }))
        .catch((): KeyStatus => ({ state: 'invalid', key, error: 'Couldn’t check this key. Try again.' }))
        .then((next) => {
          if (inflight.current?.promise === promise) {
            inflight.current = null
            set(next)
          }
          return next
        })
      inflight.current = { key, promise }
      return promise
    },
    [provider, reset, set],
  )

  /** Call on every edit: drops a result that no longer matches the field. */
  const onEdit = useCallback(
    (value: string) => {
      const s = current.current
      if (s.state !== 'idle' && s.key !== value.trim()) reset()
    },
    [reset],
  )

  return { status, check, reset, onEdit }
}
