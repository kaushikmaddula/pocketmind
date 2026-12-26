/**
 * Typed handle to the `PocketMindNative` inline module (mobile/modules/ios-app/PocketMindNative.swift).
 * `null` on web, Android, Expo Go, or a build made before the module existed — every caller must handle that,
 * so the app never crashes because a native extra is missing.
 */
import { requireOptionalNativeModule, type NativeModule } from 'expo'
import { Platform } from 'react-native'

import type { OnDeviceAvailability, OnDeviceOptions, ResearchActivityState } from './types'

export type DictationEvent = { id: string; state: 'listening' | 'partial' | 'done' | 'cancelled' | 'denied' | 'unavailable' | 'interrupted' | 'failed'; text: string }
type Events = {
  onDictation: (event: DictationEvent) => void
  onDeviceModelText: (event: { requestId: string; text: string; done: boolean; error?: string }) => void
  onApprovalHandled: (event: { approvalId: string; decision: 'approve' | 'reject'; ok: boolean }) => void
}

interface RawSharedPayload {
  id: string
  createdAt: number
  intent: string
  note?: string | null
  text?: string | null
  urls: string[]
  files: { name: string; mime: string; size: number; uri: string }[]
}

declare class PocketMindNativeModule extends NativeModule<Events> {
  startDictation(id: string): void
  stopDictation(id: string, discard: boolean): void
  readonly appGroup: string
  readonly appGroupPath: string
  setBrainConfig(baseURL: string | null, token: string | null): boolean
  getBrainConfigStatus(): { connected: boolean; baseURL?: string | null; hasToken: boolean }
  writeWidgetSnapshot(json: string): boolean
  readWidgetSnapshot(): string
  reloadWidgets(kind: string | null): void
  refreshWidgetsFromBrain(): Promise<boolean>
  askViaNative(text: string, waitSeconds: number): Promise<{ text: string; conversationId?: string | null; finished: boolean }>
  listSharedPayloads(): RawSharedPayload[]
  getSharedPayload(id: string): RawSharedPayload | null
  removeSharedPayload(id: string): void
  handleApprovalAction(approvalId: string, approve: boolean, title: string, notificationId: string): void
  areLiveActivitiesEnabled(): boolean
  startResearchActivity(taskId: string, title: string, state: ResearchActivityState): Promise<string>
  updateResearchActivity(taskId: string, state: ResearchActivityState): Promise<boolean>
  endResearchActivity(taskId: string, state: ResearchActivityState | null, immediate: boolean): Promise<boolean>
  listResearchActivities(): { id: string; taskId: string; title: string; step: string; progress?: number; status: string }[]
  onDeviceAvailability(): OnDeviceAvailability
  onDeviceGenerate(prompt: string, options: OnDeviceOptions): Promise<string>
  onDeviceStream(requestId: string, prompt: string, options: OnDeviceOptions): void
  onDeviceCancel(requestId: string): void
}

export type { RawSharedPayload }

export const native: PocketMindNativeModule | null =
  Platform.OS === 'ios' ? requireOptionalNativeModule<PocketMindNativeModule>('PocketMindNative') : null
