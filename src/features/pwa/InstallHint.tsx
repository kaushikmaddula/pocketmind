import type { ReactNode } from 'react'
import { CircleCheck, Download, EllipsisVertical, Share, SquarePlus } from 'lucide-react'
import { Button } from '@/components/ui'
import { isIOS, isStandalone, useInstallPrompt } from './install'

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-2 text-sm font-semibold text-muted">{n}</span>
      <span className="pt-0.5 text-[15px] leading-relaxed">{children}</span>
    </li>
  )
}

const inlineIcon = 'mx-0.5 inline size-[18px] -translate-y-px text-accent'

/** Platform-specific "Add to Home Screen" instructions, or a native install button on Android/Chrome. */
export function InstallHint() {
  const { canPrompt, installed, promptInstall } = useInstallPrompt()

  if (installed || isStandalone()) {
    return (
      <p className="flex items-center gap-2 text-[15px] text-success">
        <CircleCheck className="size-5" /> PocketMind is installed.
      </p>
    )
  }

  if (isIOS()) {
    return (
      <ol className="flex flex-col gap-3">
        <Step n={1}>
          Tap <Share className={inlineIcon} aria-label="Share" /> <b>Share</b> in the toolbar (in Safari it may be under <b>•••</b>).
        </Step>
        <Step n={2}>
          Choose <SquarePlus className={inlineIcon} aria-hidden /> <b>Add to Home Screen</b>. Tap <b>View More</b> if you don’t see it.
        </Step>
        <Step n={3}>
          Tap <b>Add</b>, then open PocketMind from your Home Screen.
        </Step>
      </ol>
    )
  }

  if (canPrompt) {
    return (
      <Button block icon={<Download className="size-5" />} onClick={() => void promptInstall()}>
        Install PocketMind
      </Button>
    )
  }

  return (
    <ol className="flex flex-col gap-3">
      <Step n={1}>
        Open your browser menu <EllipsisVertical className={inlineIcon} aria-label="menu" />.
      </Step>
      <Step n={2}>
        Choose <b>Install app</b> or <b>Add to Home screen</b>.
      </Step>
    </ol>
  )
}
