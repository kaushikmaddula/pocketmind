import { useState, type ReactNode } from 'react'
import { Button, Sheet } from '@/components/ui'

export interface ConfirmSheetProps {
  open: boolean
  onClose(): void
  title: string
  message: ReactNode
  confirmLabel: string
  onConfirm(): Promise<void> | void
}

/** Bottom-sheet confirmation for destructive actions. `onClose` must be stable. */
export function ConfirmSheet({ open, onClose, title, message, confirmLabel, onConfirm }: ConfirmSheetProps) {
  const [busy, setBusy] = useState(false)

  const confirm = async () => {
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="flex flex-col gap-5 px-4 pt-0.5 pb-3">
        <p className="text-[15px] leading-relaxed text-muted">{message}</p>
        <div className="flex flex-col gap-2">
          <Button variant="destructive" block loading={busy} onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
          <Button variant="secondary" block onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Sheet>
  )
}
