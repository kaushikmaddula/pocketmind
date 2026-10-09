import type { ReactNode } from 'react'
import { ScreenBody } from '@/components/ui'
import { cn } from '@/lib/cn'

export function StepBody({ children, className }: { children: ReactNode; className?: string }) {
  return <ScreenBody className={cn('px-5', className)}>{children}</ScreenBody>
}

export function StepFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="shrink-0 bg-bg px-5 pb-safe">
      <div className="flex flex-col gap-2 pt-3 pb-4">{children}</div>
    </footer>
  )
}

export function StepHeading({ title, subtitle }: { title: ReactNode; subtitle?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 pt-2 pb-5">
      <h1 className="text-[28px] leading-tight font-bold tracking-tight">{title}</h1>
      {subtitle && <p className="text-[16px] text-muted">{subtitle}</p>}
    </div>
  )
}
