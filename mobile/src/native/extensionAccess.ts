import { kv } from '@/lib/kv'
import { getToken } from '@/lib/secrets'
import { clearBrainConfig, setBrainConfig } from './brainConfig'
import { emptySnapshot } from './snapshot'
import { listResearchActivities, endResearchActivity } from './liveActivity'
import { updateWidgets, refreshWidgetsFromBrain } from './widgets'

export const ACCESS_KEY = 'pm.native.access'
let epoch = 0

export function disconnectExtensions() {
  epoch++
  kv.set(ACCESS_KEY, false)
  clearBrainConfig()
  updateWidgets(emptySnapshot())
  for (const activity of listResearchActivities()) {
    void endResearchActivity(activity.taskId, undefined, true).catch(() => {})
  }
}

/** Sharing Keychain access with Siri and widgets is separate from pairing the iPhone. */
export async function enableExtensions(url: string) {
  const started = ++epoch
  const token = await getToken()
  if (epoch !== started || !token || !url.startsWith('https://')) return false
  if (!setBrainConfig(url, token)) {
    disconnectExtensions()
    return false
  }
  kv.set(ACCESS_KEY, true)
  void refreshWidgetsFromBrain().catch(() => {})
  return true
}
