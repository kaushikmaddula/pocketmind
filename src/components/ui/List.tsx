import type { ReactNode } from 'react'
import { Link } from 'wouter'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'

export function ListGroup({ title, footer, children, className }: { title?: ReactNode; footer?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-2', className)}>
      {title && <h2 className="px-4 text-[13px] font-medium text-muted">{title}</h2>}
      <div className="divide-y divide-border overflow-hidden rounded-2xl bg-surface">{children}</div>
      {footer && <p className="px-4 text-[13px] leading-snug text-muted">{footer}</p>}
    </section>
  )
}

export interface ListRowProps {
  icon?: ReactNode
  label: ReactNode
  description?: ReactNode
  /** short value on the right, e.g. "Dark" */
  detail?: ReactNode
  /** custom right-side element, e.g. a Switch */
  trailing?: ReactNode
  onClick?(): void
  /** in-app route; renders a wouter Link */
  href?: string
  chevron?: boolean
  danger?: boolean
  className?: string
}

export function ListRow({ icon, label, description, detail, trailing, onClick, href, chevron, danger, className }: ListRowProps) {
  const interactive = !!(onClick || href)
  const body = (
    <>
      {icon && <span className={cn('flex size-6 shrink-0 items-center justify-center', danger ? 'text-danger' : 'text-text')}>{icon}</span>}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('truncate text-[16px] leading-snug', danger && 'text-danger')}>{label}</span>
        {description && <span className="text-[13px] leading-snug text-muted">{description}</span>}
      </span>
      {detail && <span className="max-w-[42%] shrink-0 truncate text-[15px] text-muted">{detail}</span>}
      {trailing}
      {(chevron ?? (interactive && !trailing)) && <ChevronRight className="-mr-1 size-[18px] shrink-0 text-muted/70" aria-hidden />}
    </>
  )
  const cls = cn(
    'flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left',
    interactive && 'transition-colors duration-150 hover:bg-text/4 active:bg-text/8',
    className,
  )
  if (href) {
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    )
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        {body}
      </button>
    )
  }
  return <div className={cls}>{body}</div>
}
