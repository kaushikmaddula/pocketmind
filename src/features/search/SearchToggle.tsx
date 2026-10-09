// CONTRACT — owned by the Search agent. Keep this exported signature exactly.
import { Globe } from 'lucide-react'
import { cn } from '@/lib/cn'
import type { ModelInfo } from '@/lib/types'

export interface SearchToggleProps {
  enabled: boolean
  onChange(enabled: boolean): void
  /** renders nothing when the model doesn't support web search */
  model?: ModelInfo
}

/** Compact globe toggle for the composer toolbar. */
export function SearchToggle({ enabled, onChange, model }: SearchToggleProps) {
  if (!model?.supportsWebSearch) return null
  return (
    <button
      type="button"
      aria-pressed={enabled}
      aria-label="Web search"
      title={enabled ? 'Web search on' : 'Web search off'}
      onClick={() => onChange(!enabled)}
      className="group flex h-11 min-w-11 shrink-0 select-none items-center justify-center"
    >
      <span
        className={cn(
          'flex h-9 items-center justify-center gap-1.5 rounded-full text-sm font-medium transition group-active:scale-95',
          enabled ? 'bg-accent/15 pl-2.5 pr-3 text-accent' : 'w-9 text-muted group-hover:bg-surface-2 group-hover:text-text',
        )}
      >
        <Globe className="size-[18px] shrink-0" aria-hidden />
        {enabled && <span>Search</span>}
      </span>
    </button>
  )
}
