import { useLocation } from 'wouter'
import { Columns3, KeyRound, Settings } from 'lucide-react'
import { Button, Spinner } from '@/components/ui'

const EXAMPLES = [
  {
    title: 'Tricky logic',
    prompt: 'A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How much does the ball cost? Explain briefly.',
  },
  { title: 'Explain simply', prompt: 'Explain how a mortgage works to someone buying their first home, in under 150 words.' },
  { title: 'Creative', prompt: 'Write a four-line poem about checking your phone first thing in the morning.' },
]

export function CompareIntro({ onExample }: { onExample(prompt: string): void }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 animate-fade-up flex-col justify-center gap-6 px-5 py-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-surface text-text">
          <Columns3 className="size-6" aria-hidden />
        </span>
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight">One prompt, several models</h1>
        <p className="text-[15px] leading-snug text-muted">
          Send the same message to 2–4 models at once. Swipe between their answers, see which was fastest and cheapest, then
          continue the best one as a normal chat.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        {EXAMPLES.map((e) => (
          <button
            key={e.title}
            type="button"
            onClick={() => onExample(e.prompt)}
            className="flex min-h-11 flex-col gap-0.5 rounded-2xl border border-border bg-surface px-4 py-3 text-left transition active:scale-[0.98] active:bg-surface-2"
          >
            <span className="text-[15px] font-medium">{e.title}</span>
            <span className="line-clamp-2 text-[13px] leading-snug text-muted">{e.prompt}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function CompareSetup({ loading, hasKeys }: { loading: boolean; hasKeys: boolean }) {
  const [, navigate] = useLocation()
  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-[15px] text-muted">
        <Spinner className="size-4" /> Loading models…
      </div>
    )
  }
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-muted">
        <KeyRound className="size-6" aria-hidden />
      </span>
      <p className="text-[15px] leading-snug text-muted">
        {hasKeys
          ? 'Compare needs at least two chat models. Refresh the model list or add another key in Settings.'
          : 'Add an API key to compare models.'}
      </p>
      <Button variant="secondary" icon={<Settings className="size-4" />} onClick={() => navigate('/settings')}>
        Open Settings
      </Button>
    </div>
  )
}
