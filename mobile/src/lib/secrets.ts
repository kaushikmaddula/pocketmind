/**
 * The Brain owner token lives only in the iOS Keychain (expo-secure-store), readable after first unlock
 * on this device only — never in SQLite, logs or backups.
 */
import * as SecureStore from 'expo-secure-store'

const TOKEN_KEY = 'pm.brain.token'

const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
}

export async function getToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(TOKEN_KEY, options)
  } catch {
    return null
  }
}

export async function setToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, token, options)
}

export async function clearToken(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY, options)
}
