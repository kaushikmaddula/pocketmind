/**
 * PocketMind iOS integrations — the only module the app needs to import. See ./README.md.
 * Every function is a safe no-op (or returns a "not available" value) on web, Android and Expo Go.
 */
export { useNativeIntegrations, type NativeIntegrationOptions } from './useNativeIntegrations'
export { setBrainConfig, clearBrainConfig, getBrainConfigStatus, testNativeConnection } from './brainConfig'
export { updateWidgets, patchWidgets, readWidgets, refreshWidgetsFromBrain, reloadWidgets } from './widgets'
export { buildWidgetSnapshot, activityStateFromTask, plainText, type SnapshotInput } from './snapshot'
export { getSharedPayload, listSharedPayloads, removeSharedPayload, promptFromSharedPayload } from './share'
export {
  registerForPush,
  setupNotificationCategories,
  setForegroundPresentation,
  listenForNotificationTaps,
  routeForPush,
  APPROVAL_CATEGORY,
  APPROVE_ACTION,
  REJECT_ACTION,
  type PushRegistration,
} from './push'
export { listenForQuickActions } from './quickActions'
export {
  areLiveActivitiesEnabled,
  startResearchActivity,
  updateResearchActivity,
  endResearchActivity,
  syncResearchActivity,
  listResearchActivities,
} from './liveActivity'
export { onDeviceAvailability, isOnDeviceModelAvailable, generateOnDevice, streamOnDevice, onDeviceTitle } from './onDevice'
export { links, routeForLink, redirectSystemPath, APP_ROUTES, SCHEME } from './links'
export type * from './types'
