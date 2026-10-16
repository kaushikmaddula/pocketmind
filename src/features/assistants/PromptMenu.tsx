import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { Link } from 'wouter'
import { ChevronRight } from 'lucide-react'
import { searchPrompts, useSavedPrompts } from '@/lib/assistants'
import { cn } from '@/lib/cn'
import { oneLine } from './format'

export interface PromptMenuProps {
  /** composer text after the leading "/" */
  query: string
  /** replaces the composer text */
  onPick(text: string): void
  onClose(): void
}

const MAX_RESULTS = 8
const card = 'overflow-hidden rounded-2xl border border-border bg-surface shadow-xl'

const finePointerQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: fine)') : undefined

function subscribeFinePointer(onChange: () => void): () => void {
  finePointerQuery?.addEventListener('change', onChange)
  return () => finePointerQuery?.removeEventListener('change', onChange)
}

function useFinePointer(): boolean {
  return useSyncExternalStore(subscribeFinePointer, () => finePointerQuery?.matches ?? false, () => false)
}

/** Keeps focus (and the phone keyboard) on the composer while tapping the menu. */
const keepFocus = (e: MouseEvent) => e.preventDefault()

/** Popover list of saved prompts shown above the composer while the draft starts with "/". Renders nothing when empty. */
export function PromptMenu({ query, onPick, onClose }: PromptMenuProps) {
  const prompts = useSavedPrompts()
  const results = useMemo(() => (prompts ? searchPrompts(prompts, query).slice(0, MAX_RESULTS) : []), [prompts, query])
  const finePointer = useFinePointer()
  const listRef = useRef<HTMLDivElement>(null)
  // the highlight resets to the top whenever the query changes
  const [highlight, setHighlight] = useState({ query, index: 0 })
  const active = highlight.query === query ? Math.min(highlight.index, Math.max(results.length - 1, 0)) : 0
  const noPrompts = prompts?.length === 0

  const latest = useRef({ query, results, active, onPick, onClose })
  useLayoutEffect(() => {
    latest.current = { query, results, active, onPick, onClose }
  })

  const listening = finePointer && (results.length > 0 || noPrompts)
  // Layout effect, not a passive one: the listener must be live the moment the menu is on screen, or an Enter
  // pressed in that first frame would send the draft instead of picking the highlighted prompt.
  useLayoutEffect(() => {
    if (!listening) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return
      const { query, results, active, onPick, onClose } = latest.current
      const handled = () => {
        e.preventDefault()
        e.stopPropagation()
      }
      if (e.key === 'Escape') {
        handled()
        onClose()
        return
      }
      const n = results.length
      if (!n) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        handled()
        setHighlight({ query, index: (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n })
      } else if (e.key === 'Enter' && !e.shiftKey) {
        handled()
        const pick = results[active]
        if (pick) onPick(pick.text)
      }
    }
    // capture on window: runs before the composer's own Enter-to-send handler
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [listening])

  useEffect(() => {
    if (!finePointer) return
    listRef.current?.querySelector<HTMLElement>('[data-active]')?.scrollIntoView?.({ block: 'nearest' })
  }, [active, finePointer])

  if (!prompts) return null

  if (noPrompts) {
    return (
      <div className={card}>
        <Link href="/assistants?tab=prompts" className="flex min-h-12 items-center gap-3 px-4 py-2.5 transition hover:bg-surface-2/60 active:bg-surface-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-[15px] font-medium">No saved prompts yet</span>
            <span className="text-[13px] text-muted">Create one in Assistants → Prompts</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
        </Link>
      </div>
    )
  }

  if (!results.length) return null

  return (
    <div ref={listRef} role="listbox" aria-label="Saved prompts" onMouseDown={keepFocus} className={cn(card, 'max-h-64 overflow-y-auto overscroll-contain py-1')}>
      {results.map((p, i) => {
        const highlighted = finePointer && i === active
        return (
          <button
            key={p.id}
            type="button"
            role="option"
            aria-selected={highlighted}
            data-active={highlighted || undefined}
            onClick={() => onPick(p.text)}
            onPointerMove={finePointer && i !== active ? () => setHighlight({ query, index: i }) : undefined}
            className={cn('flex min-h-12 w-full flex-col justify-center px-4 py-2 text-left transition-colors active:bg-surface-2', highlighted && 'bg-surface-2')}
          >
            <span className="truncate text-[15px] font-medium">{p.title}</span>
            <span className="truncate text-[13px] text-muted">{oneLine(p.text)}</span>
          </button>
        )
      })}
    </div>
  )
}
