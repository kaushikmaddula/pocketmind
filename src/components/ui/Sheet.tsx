import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { IconButton } from './IconButton'

export interface SheetProps {
  open: boolean
  onClose(): void
  title?: ReactNode
  /** 'bottom' = bottom sheet, 'left' = side drawer */
  side?: 'bottom' | 'left'
  /** bottom sheets: 'auto' grows with content (max 90dvh), 'full' is always 90dvh */
  size?: 'auto' | 'full'
  /** rendered between the title and the scroll area (e.g. a search field) */
  header?: ReactNode
  /** rendered pinned below the scroll area */
  footer?: ReactNode
  children: ReactNode
  className?: string
  /** hide the built-in close button in the title bar */
  hideClose?: boolean
  /** accessible name when there's no string title */
  ariaLabel?: string
}

const EXIT_MS = 300

export function Sheet({ open, onClose, title, side = 'bottom', size = 'auto', header, footer, children, className, hideClose, ariaLabel }: SheetProps) {
  const [mounted, setMounted] = useState(open)
  const [visible, setVisible] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const dragStart = useRef<number | null>(null)
  const [dragOffset, setDragOffset] = useState(0)
  // Callers often pass an inline onClose; keep it in a ref so the open effect doesn't re-run (and steal focus) per render.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    setVisible(false)
    const t = setTimeout(() => setMounted(false), EXIT_MS)
    return () => clearTimeout(t)
  }, [open])

  useEffect(() => {
    if (!mounted || !open) return
    const raf = requestAnimationFrame(() => setVisible(true))
    const previouslyFocused = document.activeElement as HTMLElement | null
    panelRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current()
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      previouslyFocused?.focus?.({ preventScroll: true })
    }
  }, [mounted, open])

  if (!mounted) return null

  const onTouchStart = (e: TouchEvent) => {
    dragStart.current = side === 'bottom' ? e.touches[0]!.clientY : e.touches[0]!.clientX
  }
  const onTouchMove = (e: TouchEvent) => {
    if (dragStart.current === null) return
    const pos = side === 'bottom' ? e.touches[0]!.clientY : e.touches[0]!.clientX
    const delta = side === 'bottom' ? pos - dragStart.current : dragStart.current - pos
    setDragOffset(Math.max(0, delta))
  }
  const onTouchEnd = () => {
    if (dragOffset > 80) onClose()
    dragStart.current = null
    setDragOffset(0)
  }

  const dragStyle =
    dragOffset > 0
      ? { transform: side === 'bottom' ? `translateY(${dragOffset}px)` : `translateX(-${dragOffset}px)`, transition: 'none' }
      : undefined

  return createPortal(
    <div className="viewport-fixed z-50" role="presentation">
      <div
        className={cn('absolute inset-0 bg-overlay transition-opacity duration-300 ease-out', visible ? 'opacity-100' : 'opacity-0')}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
        tabIndex={-1}
        style={dragStyle}
        className={cn(
          // iOS-style sheet curve: quick start, long soft settle
          'absolute flex flex-col bg-surface shadow-2xl outline-none transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] will-change-transform',
          side === 'bottom' &&
            cn(
              'inset-x-0 bottom-0 mx-auto max-h-[92%] w-full max-w-lg rounded-t-[22px] pb-safe',
              size === 'full' && 'h-[92%]',
              visible ? 'translate-y-0' : 'translate-y-full',
            ),
          side === 'left' &&
            cn('inset-y-0 left-0 w-[86%] max-w-[22rem] pt-safe pb-safe', visible ? 'translate-x-0' : '-translate-x-full'),
          className,
        )}
        onTouchStart={side === 'left' ? onTouchStart : undefined}
        onTouchMove={side === 'left' ? onTouchMove : undefined}
        onTouchEnd={side === 'left' ? onTouchEnd : undefined}
      >
        {side === 'bottom' && (
          <div className="flex shrink-0 justify-center pt-2 pb-1.5" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
            <span className="h-1 w-9 rounded-full bg-muted/40" />
          </div>
        )}
        {(title || !hideClose) && (
          <div
            className="flex min-h-11 shrink-0 items-center gap-3 pr-3 pb-2 pl-4"
            onTouchStart={side === 'bottom' ? onTouchStart : undefined}
            onTouchMove={side === 'bottom' ? onTouchMove : undefined}
            onTouchEnd={side === 'bottom' ? onTouchEnd : undefined}
          >
            <div className="min-w-0 flex-1 truncate text-[17px] leading-tight font-semibold">{title}</div>
            {!hideClose && <IconButton label="Close" size="sm" variant="filled" icon={<X className="size-[18px]" />} onClick={onClose} />}
          </div>
        )}
        {header && <div className="shrink-0 px-4 pb-2">{header}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        {footer && <div className="shrink-0 px-4 pt-2 pb-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}
