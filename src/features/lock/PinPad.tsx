import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Delete } from 'lucide-react'
import { cn } from '@/lib/cn'
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@/lib/lock'

export interface PinPadProps {
  /** digits to auto-submit at; omit for a 4–6 digit entry with an OK key */
  length?: number
  /** resolve false to reject the PIN (shake + haptic); the entry clears either way */
  onComplete(pin: string): Promise<boolean> | boolean
  disabled?: boolean
  /** status line under the dots */
  message?: ReactNode
  tone?: 'muted' | 'danger'
  /** accept number keys / Backspace / Enter from a hardware keyboard */
  captureKeyboard?: boolean
  className?: string
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

const SHAKE: Keyframe[] = [
  { transform: 'translateX(0)' },
  { transform: 'translateX(-12px)' },
  { transform: 'translateX(10px)' },
  { transform: 'translateX(-6px)' },
  { transform: 'translateX(4px)' },
  { transform: 'translateX(0)' },
]

function shake(el: HTMLElement | null) {
  if (!el || typeof el.animate !== 'function') return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  el.animate(SHAKE, { duration: 360, easing: 'ease-out' })
}

export function PinPad({ length, onComplete, disabled, message, tone = 'muted', captureKeyboard = true, className }: PinPadProps) {
  const [value, setValue] = useState('')
  const valueRef = useRef('')
  // keys stay visually enabled while a PIN is being checked; presses are just ignored
  const busyRef = useRef(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const dotsRef = useRef<HTMLDivElement>(null)

  const max = length ?? PIN_MAX_LENGTH
  const off = !!disabled
  const slots = length ?? Math.max(PIN_MIN_LENGTH, value.length)

  const set = (next: string) => {
    valueRef.current = next
    setValue(next)
  }

  const submit = async (pin: string) => {
    busyRef.current = true
    let ok = false
    try {
      ok = await onComplete(pin)
    } catch {
      ok = false
    } finally {
      busyRef.current = false
      set('')
    }
    if (!ok) {
      shake(dotsRef.current)
      navigator.vibrate?.([40, 60, 40])
    }
  }

  const blocked = () => !!disabled || busyRef.current

  const press = (digit: string) => {
    if (blocked() || valueRef.current.length >= max) return
    const next = valueRef.current + digit
    set(next)
    if (next.length === max) void submit(next)
  }

  const erase = () => {
    if (blocked()) return
    set(valueRef.current.slice(0, -1))
  }

  const confirm = () => {
    if (blocked() || length || valueRef.current.length < PIN_MIN_LENGTH) return
    void submit(valueRef.current)
  }

  const handlers = useRef({ press, erase, confirm })
  handlers.current = { press, erase, confirm }

  useEffect(() => {
    if (!captureKeyboard) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || rootRef.current?.closest('[inert]')) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, textarea, [contenteditable="true"]')) return
      if (/^\d$/.test(e.key)) handlers.current.press(e.key)
      else if (e.key === 'Backspace') handlers.current.erase()
      else if (e.key === 'Enter') handlers.current.confirm()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [captureKeyboard])

  return (
    <div ref={rootRef} className={cn('flex flex-col items-center gap-6', className)}>
      <div className="flex flex-col items-center gap-3">
        <div
          ref={dotsRef}
          role="img"
          aria-label={`${value.length} of ${slots} digits entered`}
          className="flex h-6 items-center justify-center gap-4"
        >
          {Array.from({ length: slots }, (_, i) => (
            <span
              key={i}
              className={cn('size-3.5 rounded-full border-2 transition-colors duration-150', i < value.length ? 'border-text bg-text' : 'border-muted')}
            />
          ))}
        </div>
        <p aria-live="polite" className={cn('min-h-5 text-center text-[15px] leading-5', tone === 'danger' ? 'text-danger' : 'text-muted')}>
          {message}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-x-6 gap-y-4">
        {DIGITS.map((d) => (
          <Key key={d} label={d} disabled={off} onPress={() => press(d)}>
            {d}
          </Key>
        ))}
        {length ? (
          <span aria-hidden />
        ) : (
          <Key label="OK" variant="plain" disabled={off || value.length < PIN_MIN_LENGTH} onPress={confirm}>
            <span className="text-[17px] font-semibold text-accent">OK</span>
          </Key>
        )}
        <Key label="0" disabled={off} onPress={() => press('0')}>
          0
        </Key>
        <Key label="Delete" variant="plain" disabled={off || value.length === 0} onPress={erase}>
          <Delete className="size-7" aria-hidden />
        </Key>
      </div>
    </div>
  )
}

function Key({
  label,
  onPress,
  disabled,
  variant = 'digit',
  children,
}: {
  label: string
  onPress(): void
  disabled?: boolean
  variant?: 'digit' | 'plain'
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onPress}
      className={cn(
        'flex size-[72px] select-none items-center justify-center rounded-full text-[28px] font-normal tabular-nums transition-[background-color,transform] duration-150 active:scale-95 disabled:pointer-events-none',
        variant === 'digit' ? 'bg-text/7 text-text active:bg-text/15 disabled:opacity-50' : 'text-text active:bg-text/7 disabled:opacity-30',
      )}
    >
      {children}
    </button>
  )
}
