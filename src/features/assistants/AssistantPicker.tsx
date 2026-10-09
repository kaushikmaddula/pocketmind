// CONTRACT STUB — owned by the Assistants agent. Keep this exported signature exactly.
import type { Assistant } from '@/lib/types'

export interface AssistantPickerProps {
  selectedId?: string
  /** undefined = plain chat (no assistant) */
  onSelect(assistant: Assistant | undefined): void
}

/** Horizontal chip row for the new-chat empty state, ending with a "Manage" chip → /assistants. */
export function AssistantPicker(_props: AssistantPickerProps) {
  return null
}
