import { useCallback, useState } from 'react'
import { Check, KeyRound, Lock, LockOpen, Timer } from 'lucide-react'
import { ListGroup, ListRow, Sheet } from '@/components/ui'
import { updateSettings, useSettings } from '@/lib/settings'
import type { LockSettings } from '@/lib/types'
import { PinFlowSheet, type PinFlowMode } from './PinFlowSheet'

const AUTO_LOCK_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 0, label: 'Immediately' },
  { minutes: 1, label: '1 min' },
  { minutes: 5, label: '5 min' },
  { minutes: 15, label: '15 min' },
  { minutes: 60, label: '1 hour' },
]

function autoLockLabel(minutes: number): string {
  return AUTO_LOCK_OPTIONS.find((o) => o.minutes === minutes)?.label ?? `${minutes} min`
}

/** A ListGroup for the Settings screen: set / change / remove PIN, auto-lock delay. */
export function LockSettingsSection() {
  const settings = useSettings()
  const [flow, setFlow] = useState<{ mode: PinFlowMode; id: number; open: boolean }>({ mode: 'set', id: 0, open: false })
  const [autoLockOpen, setAutoLockOpen] = useState(false)
  const closeFlow = useCallback(() => setFlow((f) => ({ ...f, open: false })), [])
  const closeAutoLock = useCallback(() => setAutoLockOpen(false), [])

  if (!settings) return null
  const { lock } = settings
  const start = (mode: PinFlowMode) => setFlow((f) => ({ mode, id: f.id + 1, open: true }))

  return (
    <>
      <ListGroup title="App lock" footer="Protects the app on this device. Forgetting the PIN means resetting the app.">
        {lock ? (
          <>
            <ListRow icon={<KeyRound className="size-5" />} label="Change PIN" onClick={() => start('change')} />
            <ListRow
              icon={<Timer className="size-5" />}
              label="Auto-lock"
              detail={autoLockLabel(lock.autoLockMinutes)}
              onClick={() => setAutoLockOpen(true)}
            />
            <ListRow icon={<LockOpen className="size-5" />} label="Remove PIN" danger onClick={() => start('remove')} />
          </>
        ) : (
          <ListRow icon={<Lock className="size-5" />} label="Set PIN" description="Ask for a PIN when PocketMind opens" onClick={() => start('set')} />
        )}
      </ListGroup>
      <PinFlowSheet key={flow.id} open={flow.open} mode={flow.mode} lock={lock} onClose={closeFlow} />
      {lock && <AutoLockSheet open={autoLockOpen} lock={lock} onClose={closeAutoLock} />}
    </>
  )
}

function AutoLockSheet({ open, lock, onClose }: { open: boolean; lock: LockSettings; onClose(): void }) {
  const choose = async (minutes: number) => {
    await updateSettings({ lock: { ...lock, autoLockMinutes: minutes } })
    onClose()
  }

  return (
    <Sheet open={open} onClose={onClose} title="Auto-lock">
      <div className="flex flex-col gap-3 px-4 pb-4">
        <p className="px-1 text-[15px] leading-snug text-muted">Ask for the PIN when you come back after PocketMind has been in the background this long.</p>
        <div role="radiogroup" aria-label="Auto-lock" className="divide-y divide-text/8 overflow-hidden rounded-2xl bg-surface-2">
          {AUTO_LOCK_OPTIONS.map((o) => {
            const active = o.minutes === lock.autoLockMinutes
            return (
              <button
                key={o.minutes}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => void choose(o.minutes)}
                className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left text-[16px] transition-colors duration-150 hover:bg-text/4 active:bg-text/8"
              >
                <span className="min-w-0 flex-1">{o.label}</span>
                {active && <Check className="size-5 shrink-0 text-accent" aria-hidden />}
              </button>
            )
          })}
        </div>
      </div>
    </Sheet>
  )
}
