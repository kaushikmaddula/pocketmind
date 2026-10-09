import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * Page shell pinned to the visible viewport (stays above the iOS keyboard, never leaves blank space).
 * Children are usually <TopBar/> + <ScreenBody/> (+ a bottom bar).
 */
export function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="viewport-fixed bg-bg">
      <div className={cn('mx-auto flex h-full w-full max-w-3xl flex-col pl-safe pr-safe', className)}>{children}</div>
    </div>
  )
}

export function TopBar({ left, title, subtitle, right, className }: { left?: ReactNode; title?: ReactNode; subtitle?: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <header className={cn('sticky top-0 z-20 shrink-0 bg-bg/85 pt-safe backdrop-blur-xl', className)}>
      <div className="flex h-14 items-center gap-1 px-2">
        <div className="flex min-w-11 items-center">{left}</div>
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center text-center">
          {title && <div className="w-full truncate text-[17px] font-semibold">{title}</div>}
          {subtitle && <div className="w-full truncate text-xs text-muted">{subtitle}</div>}
        </div>
        <div className="flex min-w-11 items-center justify-end">{right}</div>
      </div>
    </header>
  )
}

/** Scrollable page body. */
export function ScreenBody({ children, className }: { children: ReactNode; className?: string }) {
  return <main className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', className)}>{children}</main>
}
