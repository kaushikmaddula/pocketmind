import type { Memory, MemoryKind } from '@shared/protocol'
import type { IconName } from '@/components/icon'

export const MEMORY_KINDS: { value: MemoryKind; label: string; plural: string; icon: IconName }[] = [
  { value: 'fact', label: 'Fact', plural: 'Facts', icon: 'info.circle' },
  { value: 'preference', label: 'Preference', plural: 'Preferences', icon: 'heart' },
  { value: 'person', label: 'Person', plural: 'People', icon: 'person' },
  { value: 'project', label: 'Project', plural: 'Projects', icon: 'folder' },
  { value: 'goal', label: 'Goal', plural: 'Goals', icon: 'flag' },
  { value: 'instruction', label: 'Instruction', plural: 'Instructions', icon: 'text.badge.checkmark' },
  { value: 'event', label: 'Event', plural: 'Events', icon: 'calendar' },
]

export const kindInfo = (k: MemoryKind) => MEMORY_KINDS.find((x) => x.value === k) ?? MEMORY_KINDS[0]!

/** Pinned first, then by kind order, then most recently updated; optional kind filter + text search. */
export function sortMemories(list: readonly Memory[], kind: MemoryKind | 'all', q: string): Memory[] {
  const query = q.trim().toLowerCase()
  const order = new Map(MEMORY_KINDS.map((k, i) => [k.value, i]))
  return list
    .filter((m) => (kind === 'all' || m.kind === kind) && (!query || m.text.toLowerCase().includes(query)))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (order.get(a.kind) ?? 9) - (order.get(b.kind) ?? 9) || b.updatedAt - a.updatedAt)
}
