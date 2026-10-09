import { useCallback, useEffect, useState } from 'react'
import {
  attemptsLeft,
  clearAttempts,
  cooldownRemaining,
  loadAttempts,
  NO_ATTEMPTS,
  recordFailure,
  saveAttempts,
  type LockAttempts,
} from '@/lib/lock'

/** Wrong-PIN counter + cooldown, persisted in localStorage and shared by every PIN prompt. */
export function usePinAttempts() {
  const [state, setState] = useState<LockAttempts>(() => loadAttempts())
  const [now, setNow] = useState(() => Date.now())
  const remainingMs = cooldownRemaining(state, now)
  const waiting = remainingMs > 0

  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [waiting])

  const fail = useCallback((): LockAttempts => {
    const at = Date.now()
    const next = recordFailure(loadAttempts(), at)
    saveAttempts(next)
    setState(next)
    setNow(at)
    return next
  }, [])

  const succeed = useCallback(() => {
    clearAttempts()
    setState(NO_ATTEMPTS)
  }, [])

  return { remainingMs, waiting, fail, succeed }
}

/** "Wrong PIN", with a heads-up when the next failures will trigger a wait. */
export function wrongPinMessage(next: LockAttempts): string | undefined {
  if (cooldownRemaining(next, Date.now()) > 0) return undefined
  const left = attemptsLeft(next)
  if (left > 0 && left <= 2) return `Wrong PIN · ${left} ${left === 1 ? 'try' : 'tries'} left`
  return 'Wrong PIN'
}

/** "Try again in 25s" / "Try again in 2m 30s" */
export function cooldownMessage(remainingMs: number): string {
  const s = Math.ceil(remainingMs / 1000)
  const m = Math.floor(s / 60)
  const rest = s % 60
  const wait = m === 0 ? `${s}s` : rest === 0 ? `${m}m` : `${m}m ${rest}s`
  return `Too many attempts. Try again in ${wait}.`
}
