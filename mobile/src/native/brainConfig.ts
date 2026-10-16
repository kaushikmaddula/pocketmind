/**
 * Share the Brain URL + owner token with widgets, Siri intents, push actions and the share extension.
 * The token goes to the Keychain (App Group access group, readable after first unlock); the URL to the App Group.
 * Call setBrainConfig() whenever the owner connects or changes the Brain, and clearBrainConfig() on disconnect.
 */
import { native } from './bridge'

export function setBrainConfig(baseURL: string, token: string): boolean {
  if (!native) return false
  return native.setBrainConfig(baseURL.trim(), token.trim())
}

export function clearBrainConfig(): void {
  native?.setBrainConfig(null, null)
}

export function getBrainConfigStatus(): { connected: boolean; baseURL?: string } {
  const status = native?.getBrainConfigStatus()
  return { connected: status?.connected ?? false, baseURL: status?.baseURL ?? undefined }
}
