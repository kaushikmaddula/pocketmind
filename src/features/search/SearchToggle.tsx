// CONTRACT STUB — owned by the Search agent. Keep this exported signature exactly.
import type { ModelInfo } from '@/lib/types'

export interface SearchToggleProps {
  enabled: boolean
  onChange(enabled: boolean): void
  /** renders nothing when the model doesn't support web search */
  model?: ModelInfo
}

/** Compact globe toggle for the composer toolbar. */
export function SearchToggle(_props: SearchToggleProps) {
  return null
}
