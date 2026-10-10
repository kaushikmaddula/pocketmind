import { useState } from 'react'
import { useLocation } from 'wouter'
import { ChevronLeft } from 'lucide-react'
import { IconButton, Screen } from '@/components/ui'
import { cn } from '@/lib/cn'
import { HeroStep } from './HeroStep'
import { InstallStep } from './InstallStep'
import { KeysStep } from './KeysStep'
import { RestoreStep } from './RestoreStep'

const STEPS = 3

function StepBar({ step, onBack, showDots = true }: { step: number; onBack?(): void; showDots?: boolean }) {
  return (
    <div className="shrink-0 pt-safe">
      <div className="flex h-12 items-center px-2">
        <div className="flex w-11 shrink-0">{onBack && <IconButton label="Back" icon={<ChevronLeft className="size-6" />} onClick={onBack} />}</div>
        {showDots ? (
          <div className="flex flex-1 items-center justify-center gap-1.5" aria-label={`Step ${step + 1} of ${STEPS}`} role="img">
            {Array.from({ length: STEPS }, (_, i) => (
              <span
                key={i}
                className={cn('h-1.5 rounded-full transition-all duration-300 ease-out', i === step ? 'w-5 bg-text' : 'w-1.5 bg-muted/40')}
              />
            ))}
          </div>
        ) : (
          <div className="flex-1" />
        )}
        <div className="w-11 shrink-0" />
      </div>
    </div>
  )
}

export function WelcomeScreen() {
  const [, navigate] = useLocation()
  const [step, setStep] = useState<number | 'restore'>(0)
  const toChat = () => navigate('/', { replace: true })

  return (
    <Screen>
      {step === 'restore' ? (
        <StepBar step={0} showDots={false} onBack={() => setStep(0)} />
      ) : (
        <StepBar step={step} onBack={step === 1 ? () => setStep(0) : undefined} />
      )}
      <div
        key={step}
        className="flex min-h-0 flex-1 flex-col transition duration-300 ease-[cubic-bezier(0.2,0.7,0.2,1)] starting:translate-x-4 starting:opacity-0"
      >
        {step === 0 && <HeroStep onNext={() => setStep(1)} onRestore={() => setStep('restore')} />}
        {step === 1 && <KeysStep onDone={() => setStep(2)} />}
        {step === 2 && <InstallStep onFinish={toChat} />}
        {step === 'restore' && <RestoreStep onDone={toChat} />}
      </div>
    </Screen>
  )
}
