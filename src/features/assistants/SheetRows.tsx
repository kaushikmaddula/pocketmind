import type { ReactNode } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { Switch } from '@/components/ui'

/** Grouped rows on a sheet (sheets are bg-surface, so groups use bg-surface-2). */
export function Section({ title, footer, children }: { title: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="px-1 text-[13px] font-medium text-muted">{title}</h3>
      <div className="divide-y divide-text/8 overflow-hidden rounded-2xl bg-surface-2">{children}</div>
      {footer && <p className="px-1 text-[13px] leading-snug text-muted">{footer}</p>}
    </section>
  )
}

function RowText({ label, description }: { label: ReactNode; description?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate text-[16px] leading-snug">{label}</span>
      {description && <span className="text-[13px] leading-snug text-muted">{description}</span>}
    </span>
  )
}

export function OptionRow({
  label,
  description,
  selected,
  chevron,
  onClick,
}: {
  label: ReactNode
  description?: ReactNode
  selected: boolean
  chevron?: boolean
  onClick(): void
}) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-text/4 active:bg-text/8">
      <RowText label={label} description={description} />
      {selected && <Check className="size-5 shrink-0 text-accent" aria-label="Selected" />}
      {chevron && <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />}
    </button>
  )
}

export function ToggleRow({ label, description, checked, onChange }: { label: string; description?: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <div className="flex min-h-[52px] items-center gap-3 px-4 py-2.5">
      <RowText label={label} description={description} />
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  )
}

export function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-[52px] items-center gap-3 px-4 py-2.5">
      <span className="flex-1 text-[16px]">{label}</span>
      <span className="text-[15px] text-muted">{value}</span>
    </div>
  )
}
