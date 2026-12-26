import type { DeviceActionResult } from '@shared/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'
import { View } from 'react-native'
import { toast } from '@/components/toast'
import { report } from '@/features/device-actions/executor'
import { useTheme } from '@/theme'

/**
 * Return point for Shortcuts' x-callback-url (pocketmind://device-result?id=…&status=done|dismissed|failed).
 * Posts the outcome to the Brain and goes back to where the owner was.
 */
export default function DeviceResult() {
  const { c } = useTheme()
  const { id, status, errorMessage, result } = useLocalSearchParams<{ id?: string; status?: string; errorMessage?: string; result?: string }>()
  useEffect(() => {
    const s: DeviceActionResult['status'] = status === 'done' || status === 'dismissed' ? status : 'failed'
    if (id) {
      void report(id, { status: s, detail: errorMessage ?? result ?? (s === 'done' ? 'Shortcut ran' : s === 'dismissed' ? 'Shortcut cancelled' : 'Shortcut failed') })
        .then(() => toast(s === 'done' ? 'Shortcut done' : s === 'dismissed' ? 'Shortcut cancelled' : 'Shortcut failed', s === 'failed' ? 'error' : 'success'))
        .catch(() => toast("The shortcut ran, but the Brain wasn't told", 'error'))
    }
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }, [id, status, errorMessage, result])
  return <View style={{ flex: 1, backgroundColor: c.bg }} />
}
