import type { BrainSettings } from '@shared/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { errorCopy } from '@/api/errors'
import { queryKeys, useBrainSettings } from '@/api/queries'
import { toast } from '@/components/toast'
import { getClient } from '@/state/connection'

/** Brain settings with an optimistic patch that rolls back (and says so) if the Brain refuses. */
export function useSettings() {
  const qc = useQueryClient()
  const query = useBrainSettings()
  const patch = async (p: Partial<BrainSettings>): Promise<boolean> => {
    const prev = qc.getQueryData<BrainSettings>(queryKeys.settings)
    if (prev) qc.setQueryData<BrainSettings>(queryKeys.settings, { ...prev, ...p })
    try {
      const saved = await getClient().updateSettings(p)
      qc.setQueryData(queryKeys.settings, saved)
      return true
    } catch (err) {
      if (prev) qc.setQueryData(queryKeys.settings, prev)
      toast(`Not saved: ${errorCopy(err)}`, 'error')
      return false
    }
  }
  return { query, settings: query.data, patch }
}
