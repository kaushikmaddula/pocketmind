/**
 * Push notifications: permission + Expo push token, the Approve/Reject category, foreground presentation, and the
 * JS side of tap routing. Approve/Reject button taps are handled natively (PMNotificationActions.swift) so they work
 * from the Lock Screen without opening the app; JS only refreshes afterwards (and re-sends a missed cold-start tap).
 */
import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'

import type { DeviceRegistration } from '../../../shared/protocol'
import { native } from './bridge'
import { APPROVAL_CATEGORY, APPROVE_ACTION, DEFAULT_ACTION, REJECT_ACTION, isApprovalAction, routeForPush } from './pushRouting'

export { APPROVAL_CATEGORY, APPROVE_ACTION, REJECT_ACTION, routeForPush } from './pushRouting'

export type PushRegistration =
  | { status: 'granted'; registration: DeviceRegistration }
  | { status: 'denied' | 'unavailable'; reason: string }

/** Registers the Approve / Reject buttons. Safe to call on every launch. */
export async function setupNotificationCategories(): Promise<void> {
  if (Platform.OS !== 'ios') return
  await Notifications.setNotificationCategoryAsync(
    APPROVAL_CATEGORY,
    [
      // Unlock required: approving can send email, push code, spend money…
      { identifier: APPROVE_ACTION, buttonTitle: 'Approve', options: { opensAppToForeground: false, isAuthenticationRequired: true } },
      { identifier: REJECT_ACTION, buttonTitle: 'Reject', options: { opensAppToForeground: false, isDestructive: true } },
    ],
    { previewPlaceholder: 'PocketMind needs your approval', showTitle: true },
  )
}

/** Show PocketMind notifications as banners while the app is open (silent refresh pushes stay silent). */
export function setForegroundPresentation(): void {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as { kind?: string } | undefined
      const silent = data?.kind === 'refresh'
      return { shouldShowBanner: !silent, shouldShowList: !silent, shouldPlaySound: false, shouldSetBadge: false }
    },
  })
}

/**
 * Ask for permission (shows the iOS prompt the first time) and return the registration to POST to /v1/devices.
 * Needs a development/production build with the push entitlement and an EAS projectId in app.json.
 */
export async function registerForPush(deviceName?: string): Promise<PushRegistration> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return { status: 'unavailable', reason: 'Push needs a phone.' }
  await setupNotificationCategories()
  let permission = await Notifications.getPermissionsAsync()
  if (!permission.granted && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    })
  }
  if (!permission.granted) return { status: 'denied', reason: 'Notifications are turned off for PocketMind in Settings.' }

  const projectId =
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId
  if (!projectId) return { status: 'unavailable', reason: 'Missing EAS projectId in app.json (run `eas init`).' }
  try {
    // APNs registration can stall (no network, some simulators) — never hang the caller.
    const { data } = await withTimeout(Notifications.getExpoPushTokenAsync({ projectId }), 20_000, 'Timed out getting a push token from Apple.')
    return {
      status: 'granted',
      registration: { pushToken: data, platform: Platform.OS === 'ios' ? 'ios' : 'android', name: deviceName },
    }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Route notification taps. Call once at the root; `navigate` receives an app route (see links.ts APP_ROUTES).
 * `onApprovalDecided` fires after a native Approve/Reject so the app can refresh its inbox.
 */
export function listenForNotificationTaps(
  navigate: (route: string) => void,
  onApprovalDecided?: (event: { approvalId: string; decision: 'approve' | 'reject'; ok: boolean }) => void,
): () => void {
  const handle = (response: Notifications.NotificationResponse | null, coldStart: boolean) => {
    if (!response) return
    const data = response.notification.request.content.data as Record<string, unknown> | undefined
    if (isApprovalAction(response.actionIdentifier)) {
      // Native already handled this unless the tap launched the app before the native delegate was installed;
      // handleApprovalAction de-duplicates by notification id, so re-sending is safe.
      const approvalId = typeof data?.approvalId === 'string' ? data.approvalId : undefined
      if (coldStart && approvalId) {
        native?.handleApprovalAction(
          approvalId,
          response.actionIdentifier === APPROVE_ACTION,
          typeof data?.title === 'string' ? data.title : response.notification.request.content.body ?? '',
          response.notification.request.identifier,
        )
      }
      return
    }
    if (response.actionIdentifier !== DEFAULT_ACTION) return
    const route = routeForPush(data)
    if (route) navigate(route)
  }

  handle(Notifications.getLastNotificationResponse(), true)
  Notifications.clearLastNotificationResponse()
  const tapSubscription = Notifications.addNotificationResponseReceivedListener((response) => handle(response, false))
  const decidedSubscription = onApprovalDecided ? native?.addListener('onApprovalHandled', onApprovalDecided) : undefined
  return () => {
    tapSubscription.remove()
    decidedSubscription?.remove()
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
