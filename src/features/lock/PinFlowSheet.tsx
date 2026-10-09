import { useState } from 'react'
import { Sheet, toast } from '@/components/ui'
import { clearAttempts, createLock, DEFAULT_AUTO_LOCK_MINUTES, isValidPin, pinLengthOf, verifyPin } from '@/lib/lock'
import { updateSettings } from '@/lib/settings'
import type { LockSettings } from '@/lib/types'
import { PinPad } from './PinPad'
import { cooldownMessage, usePinAttempts, wrongPinMessage } from './usePinAttempts'

export type PinFlowMode = 'set' | 'change' | 'remove'
type Step = 'current' | 'new' | 'confirm'

const TITLES: Record<PinFlowMode, string> = { set: 'Set PIN', change: 'Change PIN', remove: 'Remove PIN' }

const PROMPTS: Record<Step, string> = {
  current: 'Enter your current PIN',
  new: 'Choose a 4–6 digit PIN',
  confirm: 'Enter the new PIN again',
}

/** Mount with a fresh `key` per opening so every flow starts at its first step. */
export function PinFlowSheet({ open, mode, lock, onClose }: { open: boolean; mode: PinFlowMode; lock?: LockSettings; onClose(): void }) {
  const [step, setStep] = useState<Step>(mode === 'set' ? 'new' : 'current')
  const [firstPin, setFirstPin] = useState('')
  const [message, setMessage] = useState<{ text: string; tone: 'muted' | 'danger' }>()
  const attempts = usePinAttempts()

  const verifyCurrent = async (pin: string) => {
    if (!lock || attempts.waiting) return false
    if (!(await verifyPin(pin, lock))) {
      const text = wrongPinMessage(attempts.fail())
      setMessage(text ? { text, tone: 'danger' } : undefined)
      return false
    }
    attempts.succeed()
    if (mode === 'remove') {
      await updateSettings({ lock: undefined })
      toast('App lock turned off', { kind: 'success' })
      onClose()
      return true
    }
    setMessage(undefined)
    setStep('new')
    return true
  }

  const complete = async (pin: string) => {
    if (step === 'current') return verifyCurrent(pin)
    if (step === 'new') {
      if (!isValidPin(pin)) return false
      setFirstPin(pin)
      setMessage(undefined)
      setStep('confirm')
      return true
    }
    if (pin !== firstPin) {
      setFirstPin('')
      setStep('new')
      setMessage({ text: 'PINs didn’t match. Try again.', tone: 'danger' })
      return false
    }
    await updateSettings({ lock: await createLock(pin, lock?.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES) })
    clearAttempts()
    toast(mode === 'set' ? 'App lock is on' : 'PIN changed', { kind: 'success' })
    onClose()
    return true
  }

  const waiting = step === 'current' && attempts.waiting
  const status = waiting ? { text: cooldownMessage(attempts.remainingMs), tone: 'danger' as const } : message
  const length = step === 'current' ? pinLengthOf(lock) : step === 'confirm' ? firstPin.length : undefined

  return (
    <Sheet open={open} onClose={onClose} title={TITLES[mode]}>
      <div className="flex flex-col items-center gap-5 px-4 pt-2 pb-6">
        <p className="text-center text-[17px] font-medium">{PROMPTS[step]}</p>
        <PinPad length={length} onComplete={complete} disabled={waiting} message={status?.text} tone={status?.tone} captureKeyboard={open} />
      </div>
    </Sheet>
  )
}
