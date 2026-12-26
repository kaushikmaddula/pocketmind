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
import { router } from 'expo-router'
import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'

import { routeForLink, links } from './links'
import { listenForNotificationTaps, setForegroundPresentation, setupNotificationCategories } from './push'
import { listenForQuickActions } from './quickActions'
import { listSharedPayloads } from './share'

export interface NativeIntegrationOptions {
  /** defaults to expo-router's router.push */
  navigate?: (route: string) => void
  onApprovalDecided?: (event: { approvalId: string; decision: 'approve' | 'reject'; ok: boolean }) => void
  /** open shares newer than this that the app hasn't shown yet (default 10 min) */
  recentShareMs?: number
}

export function useNativeIntegrations(options: NativeIntegrationOptions = {}): void {
  const optionsRef = useRef(options)
  useEffect(() => { optionsRef.current = options }, [options])
  const seenShares = useRef(new Set<string>())

  useEffect(() => {
    if (Platform.OS !== 'ios') return
    // Defer so the first navigation happens after the root navigator has mounted.
    const navigate = (route: string) =>
      setTimeout(() => (optionsRef.current.navigate ?? ((r: string) => router.push(r as never)))(route), 0)

    setForegroundPresentation()
    setupNotificationCategories().catch(() => {})

    const stopTaps = listenForNotificationTaps(navigate, (event) => optionsRef.current.onApprovalDecided?.(event))
    const stopQuickActions = listenForQuickActions(navigate)

    // If the share extension couldn't open the app (or the owner opened it later), pick up the newest share.
    const checkShares = () => {
      const maxAge = optionsRef.current.recentShareMs ?? 10 * 60 * 1000
      // Shares younger than 3 s were opened by their own pocketmind://share/<id> deep link — don't open twice.
      const fresh = listSharedPayloads().filter((payload) => {
        const age = Date.now() - payload.createdAt
        return payload.intent === 'ask' && age > 3000 && age < maxAge && !seenShares.current.has(payload.id)
      })
      const newest = fresh[fresh.length - 1]
      if (!newest) return
      fresh.forEach((payload) => seenShares.current.add(payload.id))
      const route = routeForLink(links.share(newest.id))
      if (route) navigate(route)
    }
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkShares()
    })

    return () => {
      stopTaps()
      stopQuickActions()
      appState.remove()
    }
  }, [])
}
