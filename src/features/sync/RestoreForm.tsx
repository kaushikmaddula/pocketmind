import { useState, type FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { IconButton, TextField } from '@/components/ui'
import { friendlySyncError, normalizeRecoveryCode, restoreFromCode, type RestoreResult, type SyncProgress } from '@/lib/sync'
import { KEYCHAIN_USERNAME } from './RecoveryCodeSheet'

export interface RestoreController {
  code: string
  setCode(code: string): void
  busy: boolean
  progress?: SyncProgress
  error?: string
  submit(e?: FormEvent): void
}

/** settings 'remote' on a fresh install (the backup's settings and keys win), 'fill' when merging into existing data. */
export function useRestore(policy: 'remote' | 'fill', onRestored: (result: RestoreResult) => void | Promise<void>): RestoreController {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<SyncProgress>()
  const [error, setError] = useState<string>()

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (busy) return
    if (!normalizeRecoveryCode(code)) {
      setError('That isn’t a recovery code. It has 26 letters and numbers, like 7KQ2-M9XA-…')
      return
    }
    setBusy(true)
    setError(undefined)
    void restoreFromCode(code, { settings: policy, onProgress: setProgress })
      .then(onRestored)
      .catch((err: unknown) => setError(friendlySyncError(err)))
      .finally(() => {
        setBusy(false)
        setProgress(undefined)
      })
  }

  return {
    code,
    setCode: (v) => {
      setCode(v)
      setError(undefined)
    },
    busy,
    progress,
    error,
    submit,
  }
}

export function progressText(p: SyncProgress | undefined): string {
  if (!p) return 'Restoring…'
  return p.total ? `${p.label} ${Math.min(p.done ?? 0, p.total)} of ${p.total}…` : `${p.label}…`
}

/**
 * Username + password form so iCloud Keychain offers the saved code (with Face ID) above the keyboard.
 * The submit button may live outside (e.g. a sticky footer) via `form={formId}`.
 */
export function RestoreFields({ restore, formId, autoFocus }: { restore: RestoreController; formId: string; autoFocus?: boolean }) {
  const [visible, setVisible] = useState(false)
  const { progress, busy } = restore
  const pct = progress?.total ? Math.round(((progress.done ?? 0) / progress.total) * 100) : undefined

  return (
    <form id={formId} onSubmit={restore.submit} className="flex flex-col gap-3" aria-label="Restore from cloud backup">
      <input type="text" name="username" autoComplete="username" value={KEYCHAIN_USERNAME} readOnly hidden />
      <TextField
        name="password"
        label="Recovery code"
        type={visible ? 'text' : 'password'}
        autoComplete="current-password"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        placeholder="XXXX-XXXX-XXXX-…"
        className="font-mono"
        autoFocus={autoFocus}
        disabled={busy}
        value={restore.code}
        error={restore.error}
        hint="26 letters and numbers. Dashes and spaces don’t matter."
        onChange={(e) => restore.setCode(e.target.value)}
        trailing={
          restore.code ? (
            <IconButton
              label={visible ? 'Hide code' : 'Show code'}
              className="-mr-3.5"
              icon={visible ? <EyeOff className="size-[18px] text-muted" /> : <Eye className="size-[18px] text-muted" />}
              onClick={() => setVisible((v) => !v)}
            />
          ) : undefined
        }
      />
      {busy && (
        <div className="flex flex-col gap-2 px-1 pt-1" aria-live="polite">
          <p className="text-[14px] text-muted">{progressText(progress)}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-text transition-[width] duration-200 ease-out"
              style={{ width: pct === undefined ? '15%' : `${Math.max(5, pct)}%` }}
            />
          </div>
        </div>
      )}
    </form>
  )
}
