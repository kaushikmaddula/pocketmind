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

/**
 * Checks the connection Siri, widgets and the share sheet use: asks the Brain a question from Swift with the
 * shared token. Good for a "Test Siri connection" row in Settings.
 */
export async function testNativeConnection(
  question = 'Reply with the single word: ready',
): Promise<{ ok: true; text: string; finished: boolean } | { ok: false; error: string }> {
  if (!native) return { ok: false, error: 'Only available in the iPhone app.' }
  try {
    const answer = await native.askViaNative(question, 20)
    return { ok: true, text: answer.text, finished: answer.finished }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
