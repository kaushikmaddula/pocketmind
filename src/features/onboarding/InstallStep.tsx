import { CircleCheck, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui'
import { InstallHint } from '@/features/pwa/InstallHint'
import { isStandalone } from '@/features/pwa/install'
import { StepBody, StepFooter } from './StepLayout'

export function InstallStep({ onFinish }: { onFinish(): void }) {
  const standalone = isStandalone()
  const Icon = standalone ? CircleCheck : Smartphone
  return (
    <>
      <StepBody className="flex flex-col">
        <div className="my-auto flex flex-col items-center py-8 text-center">
          <span className="flex size-16 items-center justify-center rounded-2xl bg-surface text-text">
            <Icon className="size-8" />
          </span>
          <h1 className="mt-5 text-[28px] leading-tight font-bold tracking-tight">{standalone ? 'You’re all set' : 'Add to Home Screen'}</h1>
          <p className="mt-2 max-w-sm text-[16px] text-muted">
            {standalone
              ? 'Your keys are saved on this device. Pick any model and start chatting.'
              : 'PocketMind works best as an app: full screen, opens offline, one tap away.'}
          </p>
          {!standalone && (
            <div className="mt-8 w-full max-w-sm rounded-2xl bg-surface p-4 text-left">
              <InstallHint />
            </div>
          )}
        </div>
      </StepBody>
      <StepFooter>
        <Button block size="lg" onClick={onFinish}>
          Start chatting
        </Button>
      </StepFooter>
    </>
  )
}
