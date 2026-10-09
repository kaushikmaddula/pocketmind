import { useLocation } from 'wouter'
import { CircleAlert, RotateCcw, Settings } from 'lucide-react'
import { Button } from '@/components/ui'
import { errorCopy } from '../errorCopy'

interface ErrorNoticeProps {
  code?: string
  message?: string
  providerName: string
  onRetry?: () => void
}

export function ErrorNotice({ code, message, providerName, onRetry }: ErrorNoticeProps) {
  const [, navigate] = useLocation()
  const copy = errorCopy(code, providerName, message)

  return (
    <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-danger/25 bg-danger/10 p-3.5">
      <div className="flex items-start gap-2.5">
        <CircleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
        <p className="text-[15px] leading-snug">{copy.text}</p>
      </div>
      {(onRetry || copy.openSettings) && (
        <div className="flex flex-wrap gap-2">
          {onRetry && (
            <Button variant="secondary" icon={<RotateCcw className="size-4" />} onClick={onRetry}>
              Retry
            </Button>
          )}
          {copy.openSettings && (
            <Button variant="secondary" icon={<Settings className="size-4" />} onClick={() => navigate('/settings')}>
              Open Settings
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
