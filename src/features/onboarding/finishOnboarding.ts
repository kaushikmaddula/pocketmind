import { refreshCatalog } from '@/lib/catalog'
import { setApiKey, updateSettings } from '@/lib/settings'
import { PROVIDER_IDS, type ApiKeys, type ModelInfo } from '@/lib/types'
import { chooseModelDefaults } from '@/features/models/defaults'

/** Saves validated keys, loads the catalog (failure is non-fatal), picks default + helper models, marks onboarded. */
export async function finishOnboarding(keys: ApiKeys): Promise<{ modelCount: number; catalogFailed: boolean }> {
  for (const p of PROVIDER_IDS) {
    if (keys[p]) await setApiKey(p, keys[p])
  }
  let models: ModelInfo[] = []
  let catalogFailed = false
  try {
    models = await refreshCatalog(keys)
  } catch {
    catalogFailed = true
  }
  await updateSettings({ ...chooseModelDefaults(models), onboarded: true })
  void navigator.storage?.persist?.().catch(() => false)
  return { modelCount: models.length, catalogFailed }
}
