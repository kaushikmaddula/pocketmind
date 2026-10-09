// CONTRACT STUB — owned by the Setup agent. Keep this exported signature exactly.
import type { ModelInfo } from '@/lib/types'

export interface ModelPickerSheetProps {
  open: boolean
  onClose(): void
  selectedKey?: string
  onSelect(model: ModelInfo): void
  /** sheet title, default "Choose a model" */
  title?: string
}

export function ModelPickerSheet(_props: ModelPickerSheetProps) {
  return null
}
