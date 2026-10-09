import { useState } from 'react'
import { useLocation } from 'wouter'
import { Screen } from '@/components/ui'
import { cn } from '@/lib/cn'
import { HeroStep } from './HeroStep'
import { InstallStep } from './InstallStep'
import { KeysStep } from './KeysStep'

const STEPS = 3

function StepDots({ step }: { step: number }) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-center gap-1.5 pt-safe" aria-label={`Step ${step + 1} of ${STEPS}`} role="img">
      {Array.from({ length: STEPS }, (_, i) => (
        <span key={i} className={cn('h-1.5 rounded-full transition-all duration-200', i === step ? 'w-5 bg-accent' : 'w-1.5 bg-border')} />
      ))}
    </div>
  )
}

export function WelcomeScreen() {
  const [, navigate] = useLocation()
  const [step, setStep] = useState(0)

  return (
    <Screen>
      <StepDots step={step} />
      <div
        key={step}
        className="flex min-h-0 flex-1 flex-col transition duration-250 ease-out starting:translate-x-6 starting:opacity-0"
      >
        {step === 0 && <HeroStep onNext={() => setStep(1)} />}
        {step === 1 && <KeysStep onDone={() => setStep(2)} />}
        {step === 2 && <InstallStep onFinish={() => navigate('/', { replace: true })} />}
      </div>
    </Screen>
  )
}
