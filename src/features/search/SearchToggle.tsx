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

/** ChatGPT-style "Search" pill for the composer toolbar; tinted while on. */
export function SearchToggle({ enabled, onChange, model }: SearchToggleProps) {
  if (!model?.supportsWebSearch) return null
  return (
    <button
      type="button"
      aria-pressed={enabled}
      aria-label="Web search"
      title={enabled ? 'Web search on' : 'Web search off'}
      onClick={() => onChange(!enabled)}
      className="group flex h-11 shrink-0 select-none items-center px-0.5"
    >
      <span
        className={cn(
          'flex h-9 items-center gap-1.5 rounded-full border pr-3 pl-2.5 text-[14px] font-medium transition group-active:scale-95',
          enabled
            ? 'border-transparent bg-accent/15 text-accent'
            : 'border-border text-muted group-hover:bg-surface-2 group-hover:text-text dark:border-surface-2',
        )}
      >
        <Globe className="size-[18px] shrink-0" aria-hidden />
        <span>Search</span>
      </span>
    </button>
  )
}
