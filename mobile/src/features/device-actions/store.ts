/**
 * Device actions the Brain asked for (from chat streams, task streams or the pending list on launch).
 * New pending ones are queued so the confirm sheet appears once, one at a time.
 */
import type { DeviceAction } from '@shared/protocol'
import { create } from 'zustand'

interface DeviceActionsState {
  byId: Record<string, DeviceAction>
  /** ids waiting to be presented */
  queue: string[]
  /** ids the owner already saw (presented or handled), so a refetch doesn't re-open them */
  seen: Record<string, true>
  receive(actions: DeviceAction[]): void
  /** pop the next action to present */
  next(): DeviceAction | undefined
  setStatus(id: string, status: DeviceAction['status']): void
}

export const useDeviceActions = create<DeviceActionsState>((set, get) => ({
  byId: {},
  queue: [],
  seen: {},
  receive(actions) {
    set((s) => {
      const byId = { ...s.byId }
      const queue = [...s.queue]
      for (const a of actions) {
        const prev = byId[a.id]
        // a locally finished action stays finished even if a stale list still says pending
        byId[a.id] = prev && prev.status !== 'pending' ? prev : a
        if (a.status === 'pending' && !s.seen[a.id] && !queue.includes(a.id) && (!prev || prev.status === 'pending')) queue.push(a.id)
      }
      return { byId, queue }
    })
  },
  next() {
    const { queue, byId, seen } = get()
    const id = queue[0]
    if (!id) return undefined
    set({ queue: queue.slice(1), seen: { ...seen, [id]: true } })
    const action = byId[id]
    return action?.status === 'pending' ? action : get().next()
  },
  setStatus(id, status) {
    set((s) => (s.byId[id] ? { byId: { ...s.byId, [id]: { ...s.byId[id]!, status } }, seen: { ...s.seen, [id]: true } } : s))
  },
}))
