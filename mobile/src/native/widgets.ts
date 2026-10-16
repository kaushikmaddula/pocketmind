/**
 * Keep widgets (and the Siri/briefing fallback) current. The app calls updateWidgets() after it loads or changes
 * approvals, tasks, the briefing or recent chats. Widgets also refresh themselves from the Brain every 15–60 min.
 */
import { native } from './bridge'
import { buildWidgetSnapshot, emptySnapshot, type SnapshotInput } from './snapshot'
import type { WidgetSnapshot } from './types'

/** Write a snapshot (or build one from Brain data) and reload every widget + Control Center control. */
export function updateWidgets(data: WidgetSnapshot | SnapshotInput): boolean {
  if (!native) return false
  const snapshot = isSnapshot(data) ? { ...data, updatedAt: Date.now() } : buildWidgetSnapshot(data)
  return native.writeWidgetSnapshot(JSON.stringify(snapshot))
}

/** Merge a partial change into the current snapshot (e.g. after approving one item). */
export function patchWidgets(change: Partial<WidgetSnapshot>): boolean {
  if (!native) return false
  return native.writeWidgetSnapshot(JSON.stringify({ ...readWidgets(), ...change, updatedAt: Date.now() }))
}

export function readWidgets(): WidgetSnapshot {
  if (!native) return emptySnapshot()
  try {
    return { ...emptySnapshot(), ...(JSON.parse(native.readWidgetSnapshot()) as Partial<WidgetSnapshot>) }
  } catch {
    return emptySnapshot()
  }
}

/** Ask the native side to pull approvals/tasks/briefing from the Brain itself (uses the shared token). */
export async function refreshWidgetsFromBrain(): Promise<boolean> {
  return (await native?.refreshWidgetsFromBrain()) ?? false
}

export function reloadWidgets(kind?: 'QuickAsk' | 'Inbox' | 'Briefing'): void {
  native?.reloadWidgets(kind ?? null)
}

function isSnapshot(data: WidgetSnapshot | SnapshotInput): data is WidgetSnapshot {
  return typeof (data as WidgetSnapshot).pendingApprovals === 'number' && Array.isArray((data as WidgetSnapshot).recentChats)
}
