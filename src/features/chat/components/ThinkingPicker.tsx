import { useEffect, useState, type MouseEvent } from 'react'
import { Brain, Check } from 'lucide-react'
import { cn } from '@/lib/cn'
import type { ReasoningEffort } from '@/lib/types'

const LEVELS: Record<ReasoningEffort, { label: string; hint: string }> = {
  default: { label: 'Auto', hint: 'Thinks only when the question needs it' },
  low: { label: 'Low', hint: 'Quick, light thinking' },
  medium: { label: 'Medium', hint: 'Balanced depth and speed' },
  high: { label: 'High', hint: 'Deepest thinking, slowest replies' },
}

/** Keeps focus (and the iOS keyboard) on the composer while tapping the pill or a level. */
const keepFocus = (e: MouseEvent) => e.preventDefault()

export interface ThinkingPickerProps {
  value: ReasoningEffort
  /** levels the current model accepts; renders nothing when empty */
  options: ReasoningEffort[]
  onChange(value: ReasoningEffort): void
  disabled?: boolean
}

/** Composer pill showing the thinking level, with a small menu to change it (ChatGPT-style). */
export function ThinkingPicker({ value, options, onChange, disabled }: ThinkingPickerProps) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (options.length === 0) return null
  const current = options.includes(value) ? value : 'default'
  const tinted = current !== 'default'

  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Thinking: ${LEVELS[current].label}`}
        title="Thinking level"
        disabled={disabled}
        onMouseDown={keepFocus}
        onClick={() => setOpen((v) => !v)}
        className="group flex h-11 shrink-0 select-none items-center px-0.5 disabled:opacity-50"
      >
        <span
          className={cn(
            'flex h-9 items-center gap-1.5 rounded-full border pr-3 pl-2.5 text-[14px] font-medium transition group-active:scale-95',
            tinted
              ? 'border-transparent bg-accent/15 text-accent'
              : 'border-border text-muted group-hover:bg-surface-2 group-hover:text-text dark:border-surface-2',
          )}
        >
          <Brain className="size-[18px] shrink-0" aria-hidden />
          <span>{LEVELS[current].label}</span>
        </span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden />
          <div
            role="menu"
            aria-label="Thinking level"
            className="animate-fade-up absolute bottom-full left-0 z-40 mb-2 w-64 rounded-2xl border border-border bg-bg p-1.5 shadow-soft dark:bg-surface"
          >
            <p className="px-3 pt-1.5 pb-1 text-[13px] font-medium text-muted">Thinking</p>
            {options.map((level) => (
              <button
                key={level}
                type="button"
                role="menuitemradio"
                aria-checked={level === current}
                onMouseDown={keepFocus}
                onClick={() => {
                  onChange(level)
                  setOpen(false)
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-1.5 text-left transition active:bg-surface hover:bg-surface dark:active:bg-surface-2 dark:hover:bg-surface-2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[15px]">{LEVELS[level].label}</span>
                  <span className="text-[12.5px] leading-snug text-muted">{LEVELS[level].hint}</span>
                </span>
                {level === current && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}
