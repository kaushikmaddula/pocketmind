/**
 * Where a notification tap should land, and which action ids the native side handles. Pure (node --test).
 */
import { links, routeForLink } from './links'
import type { PushData } from './types'

export const APPROVAL_CATEGORY = 'pm_approval'
export const APPROVE_ACTION = 'pm_approve'
export const REJECT_ACTION = 'pm_reject'
/** iOS default action id for a tap on the notification body */
export const DEFAULT_ACTION = 'expo.modules.notifications.actions.DEFAULT'

/** Route for a tapped notification, from its `data`. Null = just open the app. */
export function routeForPush(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const push = data as PushData & { url?: unknown }
  if (typeof push.url === 'string') {
    const route = routeForLink(push.url)
    if (route) return route
  }
  switch (push.kind) {
    case 'approval':
      return routeForLink(links.approval(push.approvalId))
    case 'task':
      return routeForLink(links.task(push.taskId))
    case 'briefing':
      return routeForLink(links.briefing())
    case 'chat':
      return routeForLink(links.chat(push.conversationId))
    case 'refresh':
      return null
    default:
      return null
  }
}

export function isApprovalAction(actionIdentifier: string): boolean {
  return actionIdentifier === APPROVE_ACTION || actionIdentifier === REJECT_ACTION
}
