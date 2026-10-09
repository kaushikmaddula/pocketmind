import { useState } from 'react'
import { CircleCheck, CircleX, ClipboardPaste, ExternalLink, Eye, EyeOff } from 'lucide-react'
import { Button, IconButton, Spinner, TextField, toast } from '@/components/ui'
import { PROVIDERS, type ProviderId } from '@/lib/types'
import { formatCredits, type KeyStatus } from './useKeyCheck'

export interface ApiKeyFieldProps {
  provider: ProviderId
  value: string
  onChange(value: string): void
  status: KeyStatus
  onCheck(value: string, opts?: { force?: boolean }): void
  autoFocus?: boolean
}

const canReadClipboard = () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function'

/** Password field with show/hide, Paste, and live validation (on paste, blur, Enter or Check). */
export function ApiKeyField({ provider, value, onChange, status, onCheck, autoFocus }: ApiKeyFieldProps) {
  const [visible, setVisible] = useState(false)
  const { name, keyPrefix } = PROVIDERS[provider]

  const accept = (text: string) => {
    onChange(text)
    onCheck(text)
  }

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (text) accept(text)
      else toast('Clipboard is empty')
    } catch {
      toast('Couldn’t read the clipboard. Long-press the field to paste.', { kind: 'error' })
    }
  }

  const trailing = value ? (
    <IconButton
      label={visible ? 'Hide key' : 'Show key'}
      className="-mr-3.5"
      icon={visible ? <EyeOff className="size-[18px] text-muted" /> : <Eye className="size-[18px] text-muted" />}
      onClick={() => setVisible((v) => !v)}
    />
  ) : canReadClipboard() ? (
    <button type="button" onClick={paste} className="-mr-3.5 flex h-11 shrink-0 items-center gap-1.5 px-3 text-[15px] font-medium text-accent">
      <ClipboardPaste className="size-4" /> Paste
    </button>
  ) : undefined

  return (
    <div className="flex flex-col gap-1">
      <TextField
        type={visible ? 'text' : 'password'}
        value={value}
        aria-label={`${name} API key`}
        placeholder={`${keyPrefix}…`}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="done"
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text').trim()
          if (!text) return
          e.preventDefault()
          accept(text)
        }}
        onBlur={() => value.trim() && onCheck(value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onCheck(value, { force: true })
        }}
        trailing={trailing}
      />
      {(status.state !== 'idle' || value.trim()) && (
        <div className="-mb-1 flex min-h-11 items-start gap-3 pt-1">
          <KeyStatusLine status={status} />
          {value.trim() && status.state !== 'valid' && (
            <Button variant="secondary" size="sm" className="ml-auto shrink-0" disabled={status.state === 'checking'} onClick={() => onCheck(value, { force: true })}>
              Check
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

export function KeyStatusLine({ status }: { status: KeyStatus }) {
  return (
    <p className="flex min-h-9 min-w-0 flex-1 items-start gap-1.5 px-1 py-2 text-[14px] leading-5" aria-live="polite">
      {status.state === 'checking' && (
        <>
          <Spinner className="size-4 shrink-0 translate-y-0.5 text-muted" />
          <span className="text-muted">Checking…</span>
        </>
      )}
      {status.state === 'valid' && (
        <>
          <CircleCheck className="size-4 shrink-0 translate-y-0.5 text-success" />
          <span className="text-success">Connected</span>
          {status.creditsUsd !== undefined && <span className="truncate text-muted">· {formatCredits(status.creditsUsd)} credits</span>}
        </>
      )}
      {status.state === 'invalid' && (
        <>
          <CircleX className="size-4 shrink-0 translate-y-0.5 text-danger" />
          <span className="line-clamp-3 min-w-0 break-words text-danger">{status.error}</span>
        </>
      )}
    </p>
  )
}

export function GetKeyLink({ provider }: { provider: ProviderId }) {
  return (
    <a
      href={PROVIDERS[provider].keyUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="-my-2 inline-flex h-11 shrink-0 items-center gap-1 text-[14px] font-medium text-accent"
    >
      Get a key <ExternalLink className="size-3.5" />
    </a>
  )
}
