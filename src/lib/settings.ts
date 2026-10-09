import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { DEFAULT_SETTINGS, type ProviderId, type Settings } from './types'

export async function getSettings(): Promise<Settings> {
  const row = await db.settings.get('settings')
  if (!row) return { ...DEFAULT_SETTINGS }
  const { id: _id, ...rest } = row
  return { ...DEFAULT_SETTINGS, ...rest }
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  return db.transaction('rw', db.settings, async () => {
    const next = { ...(await getSettings()), ...patch }
    await db.settings.put({ ...next, id: 'settings' })
    return next
  })
}

export async function setApiKey(provider: ProviderId, key: string | undefined): Promise<void> {
  const current = await getSettings()
  const keys = { ...current.keys }
  const trimmed = key?.trim()
  if (trimmed) keys[provider] = trimmed
  else delete keys[provider]
  await updateSettings({ keys })
}

/** Pushes a model to the front of the recents list (max 8). Skips the write when already first. */
export async function touchRecentModel(modelKey: string): Promise<void> {
  const { recentModelKeys } = await getSettings()
  if (recentModelKeys[0] === modelKey) return
  await updateSettings({
    recentModelKeys: [modelKey, ...recentModelKeys.filter((k) => k !== modelKey)].slice(0, 8),
  })
}

export async function toggleFavoriteModel(modelKey: string): Promise<void> {
  const { favoriteModelKeys } = await getSettings()
  await updateSettings({
    favoriteModelKeys: favoriteModelKeys.includes(modelKey)
      ? favoriteModelKeys.filter((k) => k !== modelKey)
      : [...favoriteModelKeys, modelKey],
  })
}

export function configuredProviders(settings: Settings): ProviderId[] {
  return (Object.keys(settings.keys) as ProviderId[]).filter((p) => !!settings.keys[p])
}

/** Live settings. `undefined` while the first read is in flight. */
export function useSettings(): Settings | undefined {
  return useLiveQuery(getSettings, [])
}
