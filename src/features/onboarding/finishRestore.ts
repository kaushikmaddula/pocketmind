import { updateSettings } from '@/lib/settings'
import { syncCatalog } from '@/features/settings/catalogSync'

/** After a cloud restore: keys came from the backup, so skip the keys step and load models in the background. */
export async function finishRestore(): Promise<void> {
  await updateSettings({ onboarded: true })
  void navigator.storage?.persist?.().catch(() => false)
  void syncCatalog()
}
