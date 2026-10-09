import type { LucideIcon } from 'lucide-react'
import { EyeOff, KeyRound, UserX } from 'lucide-react'
import { Button } from '@/components/ui'
import { StepBody, StepFooter } from './StepLayout'

const POINTS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: KeyRound, title: 'Keys stay on this device', text: 'Sent only to their own provider.' },
  { icon: UserX, title: 'No account', text: 'Nothing to sign up for.' },
  { icon: EyeOff, title: 'No tracking', text: 'No analytics, no servers in between.' },
]

export function HeroStep({ onNext }: { onNext(): void }) {
  return (
    <>
      <StepBody className="flex flex-col">
        <div className="my-auto flex flex-col items-center py-8 text-center">
          <img src="/logo.svg" alt="" width={96} height={96} className="size-24 drop-shadow-xl" />
          <h1 className="mt-6 text-[34px] leading-tight font-bold tracking-tight">PocketMind</h1>
          <p className="mt-2 text-[17px] text-muted">Every top model. Your keys. Your pocket.</p>
          <ul className="mt-10 flex w-full max-w-xs flex-col gap-4 text-left">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-center gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface text-accent">
                  <Icon className="size-5" />
                </span>
                <span className="flex flex-col">
                  <span className="text-[16px] font-medium">{title}</span>
                  <span className="text-[14px] text-muted">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </StepBody>
      <StepFooter>
        <Button block onClick={onNext}>
          Get started
        </Button>
      </StepFooter>
    </>
  )
}
