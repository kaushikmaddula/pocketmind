import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

interface FieldChrome {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  /** element rendered inside the field on the right (e.g. show/hide toggle) */
  trailing?: ReactNode
  /** element rendered inside the field on the left (e.g. search icon) */
  leading?: ReactNode
}

const fieldBox =
  'flex items-center gap-2 rounded-xl border bg-surface-2 px-3 transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25'

function Chrome({ id, label, hint, error, children }: FieldChrome & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="px-1 text-sm font-medium text-muted">
          {label}
        </label>
      )}
      {children}
      {error ? (
        <p className="px-1 text-sm text-danger">{error}</p>
      ) : hint ? (
        <p className="px-1 text-sm text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement>, FieldChrome {}

export function TextField({ label, hint, error, trailing, leading, className, id, ...rest }: TextFieldProps) {
  const autoId = useId()
  const fieldId = id ?? autoId
  return (
    <Chrome id={fieldId} label={label} hint={hint} error={error}>
      <div className={cn(fieldBox, error ? 'border-danger' : 'border-transparent', className)}>
        {leading}
        <input
          id={fieldId}
          aria-invalid={!!error || undefined}
          className="h-11 min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-muted"
          {...rest}
        />
        {trailing}
      </div>
    </Chrome>
  )
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, Omit<FieldChrome, 'trailing' | 'leading'> {}

export function TextArea({ label, hint, error, className, id, rows = 4, ...rest }: TextAreaProps) {
  const autoId = useId()
  const fieldId = id ?? autoId
  return (
    <Chrome id={fieldId} label={label} hint={hint} error={error}>
      <div className={cn(fieldBox, 'py-2', error ? 'border-danger' : 'border-transparent', className)}>
        <textarea
          id={fieldId}
          rows={rows}
          aria-invalid={!!error || undefined}
          className="min-w-0 flex-1 resize-none bg-transparent text-text outline-none placeholder:text-muted"
          {...rest}
        />
      </div>
    </Chrome>
  )
}
