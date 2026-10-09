import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** required for accessibility */
  label: string
  icon: ReactNode
  variant?: 'ghost' | 'filled' | 'accent'
  size?: 'md' | 'sm'
}

export function IconButton({ label, icon, variant = 'ghost', size = 'md', className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full transition active:scale-95 disabled:pointer-events-none disabled:opacity-40',
        size === 'md' ? 'size-11' : 'size-9',
        variant === 'ghost' && 'text-text hover:bg-surface-2',
        variant === 'filled' && 'bg-surface-2 text-text hover:bg-border/60',
        variant === 'accent' && 'bg-accent text-accent-fg hover:opacity-90',
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  )
}
