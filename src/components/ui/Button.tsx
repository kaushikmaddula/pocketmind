import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Spinner } from './Spinner'

/**
 * primary: high-contrast (ChatGPT style) · secondary: neutral fill · ghost: no fill
 * danger: red label on a neutral fill (secondary destructive) · destructive: solid red (final confirm)
 */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'destructive'
type Size = 'lg' | 'md' | 'sm'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  icon?: ReactNode
  block?: boolean
}

const variants: Record<Variant, string> = {
  primary: 'bg-text text-bg hover:opacity-90',
  secondary: 'bg-surface-2 text-text hover:bg-text/10',
  ghost: 'bg-transparent text-text hover:bg-text/6 active:bg-text/10',
  danger: 'bg-surface-2 text-danger hover:bg-text/10',
  destructive: 'bg-danger text-bg hover:opacity-90',
}

/** filled buttons go neutral grey when unavailable (like ChatGPT) instead of a washed-out colour */
const inactive: Record<Variant, string> = {
  primary: 'bg-surface-2 text-muted',
  secondary: 'bg-surface-2 text-muted',
  ghost: 'bg-transparent text-muted',
  danger: 'bg-surface-2 text-danger/50',
  destructive: 'bg-surface-2 text-muted',
}

const sizes: Record<Size, string> = {
  lg: 'h-12 px-5 text-[16px] gap-2',
  md: 'h-11 px-4 text-[15px] gap-2',
  sm: 'h-9 px-3 text-[14px] gap-1.5',
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  icon,
  block,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex select-none items-center justify-center rounded-xl font-medium transition-[background-color,color,opacity,transform] duration-150 active:scale-[0.98] disabled:pointer-events-none',
        disabled && !loading ? inactive[variant] : variants[variant],
        loading && 'opacity-80',
        sizes[size],
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner className="size-4" /> : icon}
      {children}
    </button>
  )
}
