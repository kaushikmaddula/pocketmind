import { create } from 'zustand'
import { refreshCatalog } from '@/lib/catalog'
import { db } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { ensureModelDefaults } from '@/features/models/defaults'

export const useCatalogSync = create<{ syncing: boolean }>(() => ({ syncing: false }))

/** Refetches every configured provider after keys change, then repairs default/helper picks. */
export async function syncCatalog(): Promise<{ ok: boolean; count: number }> {
  useCatalogSync.setState({ syncing: true })
  try {
    const { keys } = await getSettings()
    const models = await refreshCatalog(keys)
    await ensureModelDefaults(models)
    return { ok: true, count: models.length }
  } catch {
    return { ok: false, count: await db.models.count().catch(() => 0) }
  } finally {
    useCatalogSync.setState({ syncing: false })
  }
}
