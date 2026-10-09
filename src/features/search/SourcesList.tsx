// CONTRACT — owned by the Search agent. Keep this exported signature exactly.
import { useId, useMemo, useState } from 'react'
import { cn } from '@/lib/cn'
import type { Citation } from '@/lib/types'
import { COLLAPSED_SOURCES, toSourceChips } from './sources'

const CHIP =
  'flex h-8 items-center gap-1.5 rounded-full bg-surface text-[13px] leading-none transition group-hover:bg-surface-2 group-active:scale-95'

/** Small source chips under an assistant message (favicon-free: domain + title), opening in a new tab. */
export function SourcesList({ citations }: { citations: Citation[] }) {
  const labelId = useId()
  const [expanded, setExpanded] = useState(false)
  const chips = useMemo(() => toSourceChips(citations), [citations])
  if (chips.length === 0) return null
  const visible = expanded ? chips : chips.slice(0, COLLAPSED_SOURCES)
  const hidden = chips.length - visible.length

  return (
    <section aria-labelledby={labelId} className="min-w-0">
      <h3 id={labelId} className="sr-only">
        Sources
      </h3>
      <ul className="flex flex-wrap gap-x-1.5">
        {visible.map((chip, i) => (
          <li key={chip.url} className="min-w-0 max-w-full">
            <a
              href={chip.url}
              target="_blank"
              rel="noopener noreferrer"
              title={chip.title ? `${chip.title}\n${chip.url}` : chip.url}
              className="group flex h-10 max-w-full items-center"
            >
              <span className={cn(CHIP, 'max-w-full min-w-0 pr-3 pl-1')}>
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-bg text-[11px] font-semibold tabular-nums text-muted">
                  {i + 1}
                </span>
                <span className="max-w-36 shrink-0 truncate font-medium text-text">{chip.domain}</span>
                {chip.title && <span className="max-w-40 min-w-0 truncate text-muted">{chip.title}</span>}
                <span className="sr-only">(opens in a new tab)</span>
              </span>
            </a>
          </li>
        ))}
        {hidden > 0 && (
          <li>
            <button
              type="button"
              aria-label={`Show ${hidden} more ${hidden === 1 ? 'source' : 'sources'}`}
              onClick={() => setExpanded(true)}
              className="group flex h-10 items-center"
            >
              <span className={cn(CHIP, 'px-3 font-medium tabular-nums text-muted')}>+{hidden}</span>
            </button>
          </li>
        )}
      </ul>
    </section>
  )
}
