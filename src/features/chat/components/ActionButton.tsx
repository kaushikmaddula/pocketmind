import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** Muted 40px icon button for the dense message action rows. */
export function ActionButton({
  label,
  icon,
  className,
  ...rest
}: { label: string; icon: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition active:scale-95 active:bg-surface-2 disabled:pointer-events-none disabled:opacity-40 hover:bg-surface hover:text-text',
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  )
}
