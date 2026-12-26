/**
 * Shapes shared between JS and the Swift side (targets/_shared, modules/ios-app).
 * Keep in sync with: PMSnapshot (targets/_shared/PMCache.swift), PMSharedPayload (PMShareInbox.swift),
 * ResearchActivityAttributes.ContentState (targets/widgets/_shared).
 */

/** What widgets, Siri and the share sheet can show without a network call. Small on purpose (< 8 KB). */
export interface WidgetSnapshot {
  /** epoch ms; set automatically by updateWidgets() */
  updatedAt: number
  ownerName?: string
  briefing?: { id?: string; date: string; summary: string; createdAt?: number }
  pendingApprovals: number
  /** newest first, max 3 */
  approvals: { id: string; title: string; tool?: string; risk?: string }[]
  runningTasks: number
  /** newest first, max 3 */
  tasks: { id: string; title: string; status: string; step?: string; progress?: number }[]
  /** max 4 */
  recentChats: { id: string; title: string; updatedAt?: number }[]
  /** prefilled prompts for the medium Quick Ask widget, max 3 shown */
  quickPrompts: string[]
}

export interface SharedFile {
  name: string
  mime: string
  size: number
  /** file:// URI inside the App Group container; readable by the app until removeSharedPayload(id) */
  uri: string
}

/** Something shared into PocketMind from another app via the share sheet. */
export interface SharedPayload {
  id: string
  createdAt: number
  /** what the owner tapped: Ask PocketMind, or Library/task while the Brain wasn't connected yet */
  intent: 'ask' | 'library' | 'task'
  /** the note/question typed in the sheet */
  note?: string
  text?: string
  urls: string[]
  files: SharedFile[]
}

export interface ResearchActivityState {
  /** "Reading 8 sources" */
  step: string
  /** 0…1; omit for an indeterminate bar */
  progress?: number
  status: 'running' | 'waiting' | 'done' | 'error'
  /** short result line once finished */
  detail?: string
}

export type OnDeviceUnavailableReason =
  | 'ok'
  | 'os_too_old'
  | 'device_not_eligible'
  | 'apple_intelligence_off'
  | 'model_not_ready'
  | 'sdk_missing'
  | 'not_ios'
  | 'unknown'

export interface OnDeviceAvailability {
  available: boolean
  reason: OnDeviceUnavailableReason
}

export interface OnDeviceOptions {
  /** system-style instructions for the session */
  instructions?: string
  temperature?: number
  maxTokens?: number
}

/**
 * `data` the Brain puts on Expo push messages (see PMNotificationActions.swift for the full contract).
 * Approval pushes must also set `categoryId: "pm_approval"` so iOS shows Approve / Reject.
 */
export type PushData =
  | { kind: 'approval'; approvalId: string; title?: string; taskId?: string }
  | { kind: 'task'; taskId: string; conversationId?: string }
  | { kind: 'briefing'; briefingId?: string }
  | { kind: 'chat'; conversationId: string }
  | { kind: 'refresh'; taskId?: string; title?: string; step?: string; progress?: number; status?: string }
  | { kind?: undefined; url?: string }
