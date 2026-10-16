/**
 * Face ID / passcode gate. Locks on launch and after the app has been in the background longer than
 * the chosen timeout; while the app is inactive (app switcher) a privacy cover hides the content.
 */
import * as LocalAuthentication from 'expo-local-authentication'
import { AppState, type AppStateStatus } from 'react-native'
import { create } from 'zustand'
import { kv } from '@/lib/kv'

const ENABLED_KEY = 'pm.lock.enabled'
const TIMEOUT_KEY = 'pm.lock.timeoutMin'

/** minutes in the background before locking again; 0 = immediately */
export const LOCK_TIMEOUTS = [0, 1, 5, 15, 60] as const
export type LockTimeout = (typeof LOCK_TIMEOUTS)[number]

interface LockState {
  enabled: boolean
  timeoutMin: LockTimeout
  locked: boolean
  /** app switcher / control centre: hide content without locking */
  covered: boolean
  authenticating: boolean
  error?: string
  unlock(): Promise<boolean>
  setEnabled(enabled: boolean): Promise<boolean>
  setTimeoutMin(min: LockTimeout): void
}

export const useLock = create<LockState>((set, get) => ({
  enabled: kv.get<boolean>(ENABLED_KEY, false),
  timeoutMin: kv.get<LockTimeout>(TIMEOUT_KEY, 1),
  locked: kv.get<boolean>(ENABLED_KEY, false),
  covered: false,
  authenticating: false,

  async unlock() {
    if (get().authenticating) return false
    set({ authenticating: true, error: undefined })
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock PocketMind',
        fallbackLabel: 'Use passcode',
        disableDeviceFallback: false,
      })
      if (result.success) {
        set({ locked: false, authenticating: false })
        return true
      }
      const cancelled = result.error === 'user_cancel' || result.error === 'system_cancel' || result.error === 'app_cancel'
      set({ authenticating: false, error: cancelled ? undefined : "Couldn't verify it's you. Try again." })
      return false
    } catch {
      set({ authenticating: false, error: "Face ID isn't available right now." })
      return false
    }
  },

  async setEnabled(enabled) {
    if (enabled) {
      const level = await LocalAuthentication.getEnrolledLevelAsync()
      if (level === LocalAuthentication.SecurityLevel.NONE) {
        set({ error: 'Set up Face ID or a passcode on this iPhone first.' })
        return false
      }
      // confirm it works before turning it on, so the owner can't lock themselves out
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Turn on Face ID lock', disableDeviceFallback: false })
      if (!result.success) return false
    }
    kv.set(ENABLED_KEY, enabled)
    set({ enabled, locked: false, error: undefined })
    return true
  },

  setTimeoutMin(min) {
    kv.set(TIMEOUT_KEY, min)
    set({ timeoutMin: min })
  },
}))

let backgroundAt: number | null = null
let watching = false

export function startLockWatch(): void {
  if (watching) return
  watching = true
  AppState.addEventListener('change', (next: AppStateStatus) => {
    const s = useLock.getState()
    if (next === 'background') {
      backgroundAt = Date.now()
      useLock.setState({ covered: s.enabled })
    } else if (next === 'inactive') {
      if (s.enabled) useLock.setState({ covered: true })
    } else if (next === 'active') {
      const away = backgroundAt ? Date.now() - backgroundAt : 0
      backgroundAt = null
      const shouldLock = s.enabled && !s.authenticating && away > 0 && away >= s.timeoutMin * 60_000
      useLock.setState({ covered: false, locked: s.locked || shouldLock })
    }
  })
}
