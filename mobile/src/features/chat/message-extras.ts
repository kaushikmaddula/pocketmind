/**
 * Approvals and device actions raised during a turn arrive only as stream events (Message has no field
 * for them), so they are remembered per assistant message to keep their cards in the chat afterwards.
 */
import type { Approval, DeviceAction } from '@shared/protocol'
import { kv, useKv } from '@/lib/kv'

export interface MessageExtras {
  approvals: Approval[]
  deviceActions: DeviceAction[]
}

const key = (messageId: string) => `pm.extras.${messageId}`
const EMPTY: MessageExtras = { approvals: [], deviceActions: [] }

export function saveExtras(messageId: string, extras: MessageExtras): void {
  if (!extras.approvals.length && !extras.deviceActions.length) return
  kv.set(key(messageId), extras)
}

export function useExtras(messageId: string): MessageExtras {
  return useKv<MessageExtras>(key(messageId), EMPTY)[0]
}
