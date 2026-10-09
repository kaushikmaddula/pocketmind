import { useCallback, useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui'
import { pinLengthOf, verifyPin } from '@/lib/lock'
import type { LockSettings } from '@/lib/types'
import { PinPad } from './PinPad'
import { resetApp } from './resetApp'
import { cooldownMessage, usePinAttempts, wrongPinMessage } from './usePinAttempts'

export function LockScreen({ lock, onUnlock }: { lock: LockSettings; onUnlock(): void }) {
  const attempts = usePinAttempts()
  const [message, setMessage] = useState<string>()
  const [forgot, setForgot] = useState(false)
  const closeForgot = useCallback(() => setForgot(false), [])

  const check = async (pin: string) => {
    if (attempts.waiting) return false
    if (await verifyPin(pin, lock)) {
      attempts.succeed()
      onUnlock()
      return true
    }
    setMessage(wrongPinMessage(attempts.fail()))
    return false
  }

  const status = attempts.waiting ? cooldownMessage(attempts.remainingMs) : message

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-7 overflow-y-auto px-6 py-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <img src="/logo.svg" alt="" width={64} height={64} className="size-16 drop-shadow-xl" />
          <h1 className="text-[22px] font-semibold tracking-tight">Enter PIN</h1>
        </div>
        <PinPad
          length={pinLengthOf(lock)}
          onComplete={check}
          disabled={attempts.waiting}
          message={status}
          tone={status ? 'danger' : 'muted'}
          captureKeyboard={!forgot}
        />
      </div>
      <div className="flex shrink-0 justify-center pb-3">
        <button type="button" className="h-11 rounded-xl px-4 text-[15px] font-medium text-muted transition-colors active:bg-text/7 active:text-text" onClick={() => setForgot(true)}>
          Forgot PIN?
        </button>
      </div>
      {forgot && <ForgotPinPanel onCancel={closeForgot} />}
    </>
  )
}

/** Rendered inside the lock overlay: the shared Sheet sits below it (z-50). */
function ForgotPinPanel({ onCancel }: { onCancel(): void }) {
  const [busy, setBusy] = useState(false)
  const titleId = useId()
  const textId = useId()

  useEffect(() => {
    if (busy) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  const reset = async () => {
    setBusy(true)
    await resetApp()
  }

  return (
    <div className="absolute inset-0 flex items-end justify-center bg-overlay transition-opacity duration-300 starting:opacity-0" onClick={busy ? undefined : onCancel} role="presentation">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        className="w-full max-w-lg rounded-t-[22px] bg-surface px-4 pt-5 pb-safe shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] starting:translate-y-full"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col gap-4 pb-3">
          <h2 id={titleId} className="text-[17px] font-semibold">
            Reset PocketMind?
          </h2>
          <p id={textId} className="text-[15px] leading-relaxed text-muted">
            Your PIN can’t be recovered. The only way back in is to reset the app, which permanently deletes every chat, memory,
            setting and API key on this device.
          </p>
          <div className="flex flex-col gap-2">
            <Button variant="destructive" block loading={busy} onClick={() => void reset()}>
              Reset app
            </Button>
            <Button variant="secondary" block autoFocus disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
