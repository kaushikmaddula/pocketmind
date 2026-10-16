/**
 * Home-screen quick actions (long-press the icon). The four items are static (app.json → expo-quick-actions
 * `iosActions`), so they appear before the app ever runs: New chat, Ask with camera, Research, Approvals.
 * Each carries `params.link` (a pocketmind:// URL) that goes through routeForLink().
 */
import * as QuickActions from 'expo-quick-actions'
import { Platform } from 'react-native'

import { routeForLink } from './links'

function routeFor(action: QuickActions.Action | null | undefined): string | null {
  const link = action?.params?.link ?? action?.params?.href
  return typeof link === 'string' ? routeForLink(link) : null
}

/** Route the quick action that launched the app (if any) and any later ones. Returns an unsubscribe function. */
export function listenForQuickActions(navigate: (route: string) => void): () => void {
  if (Platform.OS !== 'ios') return () => {}
  const initial = routeFor(QuickActions.initial)
  if (initial) navigate(initial)
  const subscription = QuickActions.addListener((action) => {
    const route = routeFor(action)
    if (route) navigate(route)
  })
  return () => subscription.remove()
}
