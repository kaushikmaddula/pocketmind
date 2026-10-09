import type { KeyboardEvent } from 'react'
import { cn } from '@/lib/cn'

export interface TabOption<T extends string> {
  value: T
  label: string
}

export const tabId = (value: string) => `assistants-tab-${value}`
export const panelId = (value: string) => `assistants-panel-${value}`

/** Segmented tab bar; pair with `role="tabpanel"` + `id={panelId(value)}` + `aria-labelledby={tabId(value)}`. */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: TabOption<T>[]; value: T; onChange(value: T): void; label: string }) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const i = tabs.findIndex((t) => t.value === value)
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]
    if (!next) return
    onChange(next.value)
    document.getElementById(tabId(next.value))?.focus()
  }

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-surface p-1">
      {tabs.map((t) => {
        const active = t.value === value
        return (
          <button
            key={t.value}
            id={tabId(t.value)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId(t.value)}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.value)}
            className={cn(
              'flex h-10 items-center justify-center rounded-[10px] text-[15px] font-medium transition-colors duration-150',
              active ? 'bg-bg text-text shadow-[0_1px_3px_rgb(0_0_0/0.12)] dark:bg-muted/25 dark:shadow-none' : 'text-muted active:text-text',
            )}
          >
            {t.label}
          </button>
        )
      })}
    </div>
  )
}
