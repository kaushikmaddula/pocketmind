/**
 * One hook for the root layout that wires every native entry point into navigation:
 * notification taps, quick actions, and share-sheet payloads that arrived without a deep link.
 * Widgets, Siri, Control Center and Live Activities open pocketmind:// URLs, which Expo Router handles itself
 * (optionally via `redirectSystemPath` from ./links in src/app/+native-intent.tsx).
 *
 *   export default function RootLayout() {
 *     useNativeIntegrations({ onApprovalDecided: () => refetchInbox() })
 *     ...
 *   }
 */
import { router, useGlobalSearchParams } from 'expo-router'
import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'

import { kv } from '@/lib/kv'
import { useLock } from '@/state/lock'
import { routeForLink, links } from './links'
import { listenForNotificationTaps, setForegroundPresentation, setupNotificationCategories } from './push'
import { listenForQuickActions } from './quickActions'
import { listSharedPayloads } from './share'

export interface NativeIntegrationOptions {
  /** defaults to expo-router's router.push */
  navigate?: (route: string) => void
  onApprovalDecided?: (event: { approvalId: string; decision: 'approve' | 'reject'; ok: boolean }) => void
  /** open shares newer than this that the app hasn't shown yet (default 7 days, matching the native inbox) */
  recentShareMs?: number
}

export function useNativeIntegrations(options: NativeIntegrationOptions = {}): void {
  const optionsRef = useRef(options)
  useEffect(() => { optionsRef.current = options }, [options])
  const { shareId } = useGlobalSearchParams<{ shareId?: string }>()
  const currentShare = useRef(shareId)
  useEffect(() => { currentShare.current = shareId }, [shareId])

  useEffect(() => {
    if (Platform.OS !== 'ios') return
    // Defer so the first navigation happens after the root navigator has mounted.
    const navigate = (route: string) =>
      setTimeout(() => (optionsRef.current.navigate ?? ((r: string) => router.push(r as never)))(route), 0)

    setForegroundPresentation()
    setupNotificationCategories().catch(() => {})

    const stopTaps = listenForNotificationTaps(navigate, (event) => optionsRef.current.onApprovalDecided?.(event))
    const stopQuickActions = listenForQuickActions(navigate)

    // The extension writes a local draft and never launches the host app. Wait for the
    // navigator and Face ID before presenting one draft. Leave files intact for uploads.
    let timer: ReturnType<typeof setTimeout> | undefined
    const checkShares = () => {
      const { locked, covered, authenticating } = useLock.getState()
      if (AppState.currentState !== 'active' || locked || covered || authenticating) return
      const now = Date.now()
      const maxAge = optionsRef.current.recentShareMs ?? 7 * 24 * 60 * 60 * 1000
      const drafts = listSharedPayloads().filter(({ id, intent, createdAt }) =>
        intent === 'ask' && /^s\d+-[a-f0-9]{6}$/.test(id) && createdAt <= now && now - createdAt < maxAge)
      const key = 'pm.share.reviewed'
      const seen = new Set(kv.get<string[]>(key, []))
      const active = drafts.find(({ id }) => id === currentShare.current)
      if (active) {
        seen.add(active.id)
      } else {
        const newest = drafts.slice().reverse().find(({ id }) => !seen.has(id))
        if (newest) {
          const route = routeForLink(links.share(newest.id))
          if (!route) return
          if (optionsRef.current.navigate) optionsRef.current.navigate(route)
          else router.push(route as never)
          seen.add(newest.id)
        }
      }
      // Remember only IDs still in the inbox. No shared text, file paths or links go into preferences.
      if (seen.size) kv.set(key, drafts.filter(({ id }) => seen.has(id)).map(({ id }) => id))
    }
    const scheduleCheck = () => {
      clearTimeout(timer)
      timer = setTimeout(checkShares, 300)
    }
    scheduleCheck()
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') scheduleCheck()
    })
    const unsubscribe = useLock.subscribe((state, previous) => {
      if ((previous.locked || previous.covered || previous.authenticating)
        && !state.locked && !state.covered && !state.authenticating) scheduleCheck()
    })

    return () => {
      clearTimeout(timer)
      unsubscribe()
      stopTaps()
      stopQuickActions()
      appState.remove()
    }
  }, [])
}
