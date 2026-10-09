import { useLocation } from 'wouter'
import { KeyRound, Settings } from 'lucide-react'
import { Button, Spinner } from '@/components/ui'

export type SetupIssue =
  | { kind: 'loading' }
  | { kind: 'no-models' }
  | { kind: 'missing-key'; providerName: string; modelName: string }
  | { kind: 'model-gone'; modelName: string }

interface SetupCardProps {
  issue: SetupIssue
  /** opens the model picker; omitted when there is nothing else to pick */
  onChooseModel?: () => void
}

export function SetupCard({ issue, onChooseModel }: SetupCardProps) {
  const [, navigate] = useLocation()

  if (issue.kind === 'loading') {
    return (
      <div className="flex items-center justify-center gap-2 py-4 text-[15px] text-muted" role="status">
        <Spinner className="size-4" />
        Loading models…
      </div>
    )
  }

  const { title, body, settings } =
    issue.kind === 'no-models'
      ? { title: 'No models yet', body: 'Add an API key in Settings to load your models.', settings: true }
      : issue.kind === 'missing-key'
        ? {
            title: `${issue.providerName} key needed`,
            body: `Add your ${issue.providerName} key in Settings to chat with ${issue.modelName}.`,
            settings: true,
          }
        : { title: 'Model unavailable', body: `${issue.modelName} isn't available with your current keys. Choose another model.`, settings: false }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-3 rounded-2xl border border-border bg-surface p-4 text-left">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-accent">
          <KeyRound className="size-5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-[16px] font-semibold">{title}</p>
          <p className="text-[15px] leading-snug text-muted">{body}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {settings && (
          <Button icon={<Settings className="size-4" />} onClick={() => navigate('/settings')}>
            Open Settings
          </Button>
        )}
        {onChooseModel && (
          <Button variant="secondary" onClick={onChooseModel}>
            Choose another model
          </Button>
        )}
      </div>
    </div>
  )
}
