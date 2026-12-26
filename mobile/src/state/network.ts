/**
 * Online/offline, from NetInfo. Also drives React Query's onlineManager so fetches pause offline and
 * resume on reconnect, and lets the chat outbox flush as soon as the connection is back.
 */
import NetInfo from '@react-native-community/netinfo'
import { onlineManager } from '@tanstack/react-query'
import { create } from 'zustand'

interface NetworkState {
  online: boolean
}

export const useNetwork = create<NetworkState>(() => ({ online: true }))

let started = false

export function startNetworkWatch(): void {
  if (started) return
  started = true
  NetInfo.addEventListener((state) => {
    // isInternetReachable is null while unknown; only treat an explicit false as offline
    const online = state.isConnected !== false && state.isInternetReachable !== false
    if (online !== useNetwork.getState().online) useNetwork.setState({ online })
  })
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => setOnline(state.isConnected !== false && state.isInternetReachable !== false)),
  )
}

export function useOnline(): boolean {
  return useNetwork((s) => s.online)
}
