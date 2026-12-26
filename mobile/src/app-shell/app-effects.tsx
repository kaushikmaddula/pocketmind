/**
 * App-wide background behaviour while paired:
 * - back in the foreground → resume broken streams, refresh inbox counts, check pending device actions
 * - back online → send the outbox
 * - device actions that need the owner → present the confirm sheet, one at a time, when unlocked
 */
import { router } from 'expo-router'
import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { queryClient, queryKeys } from '@/api/queries'
import { stopReading } from '@/features/chat/read-aloud'
import { useChatRuntime } from '@/features/chat/runtime'
import { isPresentingDeviceAction, usePresenting } from '@/features/device-actions/presenting'
import { useDeviceActions } from '@/features/device-actions/store'
import { getClient } from '@/state/connection'
import { useLock } from '@/state/lock'
import { useNativeIntegrations } from '@/native/useNativeIntegrations'
import { useNetwork } from '@/state/network'

async function checkPendingDeviceActions() {
  try {
    const { actions } = await getClient().deviceActions('pending')
    useDeviceActions.getState().receive(actions)
  } catch {
    // offline or Brain down: try again next foreground
  }
}

export function AppEffects() {
  useNativeIntegrations({ onApprovalDecided: () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.approvals })
    void queryClient.invalidateQueries({ queryKey: queryKeys.tasks })
  } })
  const online = useNetwork((s) => s.online)
  const queueLength = useDeviceActions((s) => s.queue.length)
  const locked = useLock((s) => s.locked)
  const presenting = usePresenting((s) => s.presenting)
  const wasOnline = useRef(online)

  useEffect(() => {
    void useChatRuntime.getState().loadOutbox()
    void checkPendingDeviceActions()
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      useChatRuntime.getState().resumeAll()
      void checkPendingDeviceActions()
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks })
      void queryClient.invalidateQueries({ queryKey: queryKeys.approvals })
    })
    return () => { sub.remove(); void stopReading() }
  }, [])

  useEffect(() => {
    if (online && !wasOnline.current) {
      void useChatRuntime.getState().flushOutbox()
      useChatRuntime.getState().resumeAll()
      void queryClient.invalidateQueries()
    }
    wasOnline.current = online
  }, [online])

  useEffect(() => {
    if (!queueLength || locked || presenting) return
    const t = setTimeout(() => {
      if (isPresentingDeviceAction() || useLock.getState().locked) return
      const next = useDeviceActions.getState().next()
      if (next) router.push({ pathname: '/device-action/[id]', params: { id: next.id } })
    }, 600)
    return () => clearTimeout(t)
  }, [queueLength, locked, presenting])

  return null
}
