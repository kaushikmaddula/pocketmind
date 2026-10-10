import { useState, type FormEvent } from 'react'
import { Check, Copy, KeyRound } from 'lucide-react'
import { Button, Sheet } from '@/components/ui'
import { useCopy } from '@/features/chat/hooks/useCopy'
import { formatRecoveryCode } from '@/lib/sync'

/** Username stored with the code in iCloud Keychain / password managers. */
export const KEYCHAIN_USERNAME = 'PocketMind'

export function RecoveryCodeSheet({ open, code, firstTime, onClose }: { open: boolean; code: string; firstTime?: boolean; onClose(): void }) {
  const formatted = formatRecoveryCode(code)
  const [copied, copy] = useCopy()

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Your recovery code"
      footer={
        <Button block onClick={onClose}>
          {firstTime ? 'I’ve saved it' : 'Done'}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 px-4 pb-3">
        <p className="px-1 text-[15px] leading-snug text-muted">
          {firstTime
            ? 'Cloud backup is on. To restore your chats on a new install, you’ll need this code.'
            : 'Use this code to restore your chats on a new install.'}
        </p>
        <output
          aria-label="Recovery code"
          className="block rounded-2xl bg-surface-2 px-4 py-4 text-center font-mono text-[19px] leading-relaxed font-semibold tracking-wide break-all select-all"
        >
          {formatted}
        </output>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => copy(formatted)}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <SaveToPasswords key={code} password={formatted} />
        </div>
        <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-[14px] leading-snug text-danger">
          Without this code your backup can’t be opened. PocketMind can’t recover it for you.
        </p>
      </div>
    </Sheet>
  )
}

/**
 * A real username/password form: submitting it (and the form going away) is what makes iOS offer
 * "Save Password", so the code lands in iCloud Keychain and comes back with Face ID on restore.
 */
function SaveToPasswords({ password }: { password: string }) {
  const [submitted, setSubmitted] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
  }
  if (submitted) {
    return (
      <p className="flex min-h-11 items-center justify-center rounded-xl bg-surface-2 px-3 text-center text-[13px] leading-snug text-muted">
        If asked, tap Save Password
      </p>
    )
  }
  return (
    <form onSubmit={submit} className="contents" aria-label="Save recovery code to Passwords">
      <input type="text" name="username" autoComplete="username" value={KEYCHAIN_USERNAME} readOnly hidden />
      <input type="password" name="password" autoComplete="new-password" defaultValue={password} tabIndex={-1} aria-hidden className="sr-only" />
      <Button type="submit" variant="secondary" icon={<KeyRound className="size-4" />}>
        Save to Passwords
      </Button>
    </form>
  )
}
