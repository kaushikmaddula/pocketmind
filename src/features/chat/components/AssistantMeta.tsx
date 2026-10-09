import { useState } from 'react'
import { BookmarkPlus, Check, Copy, Play, RefreshCw } from 'lucide-react'
import type { Message } from '@/lib/types'
import { cn } from '@/lib/cn'
import { Spinner } from '@/components/ui'
import { useCopy } from '../hooks/useCopy'
import type { MessageActions } from '../messageActions'
import { metaLine } from '../messageUtils'
import { ActionButton } from './ActionButton'

interface AssistantMetaProps {
  message: Message
  content: string
  modelLabel: string
  /** the reply is finished; until then the row keeps its space but stays invisible (no jump when it appears) */
  ready: boolean
  stopped: boolean
  interrupted: boolean
  canRegenerate: boolean
  canContinue: boolean
  canRemember: boolean
  actions: MessageActions
}

export function AssistantMeta({
  message,
  content,
  modelLabel,
  ready,
  stopped,
  interrupted,
  canRegenerate,
  canContinue,
  canRemember,
  actions,
}: AssistantMetaProps) {
  const [copied, copy] = useCopy()
  const [saving, setSaving] = useState(false)

  const remember = () => {
    setSaving(true)
    void actions.remember(message).finally(() => setSaving(false))
  }

  return (
    <div
      inert={!ready}
      className={cn(
        '-ml-2.5 mt-1 flex h-10 items-center transition-opacity duration-200 ease-out',
        ready ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      {canContinue && (
        <button
          type="button"
          onClick={() => actions.continueReply(message.id)}
          className="relative mr-1 ml-1 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-surface px-3 text-[13px] font-medium text-text transition after:absolute after:-inset-y-1 after:inset-x-0 active:scale-95 hover:bg-surface-2"
        >
          <Play className="size-3.5 fill-current" aria-hidden />
          Continue
        </button>
      )}
      {content && (
        <ActionButton
          label={copied ? 'Copied' : 'Copy'}
          icon={copied ? <Check className="size-[18px] text-text" /> : <Copy className="size-[18px]" />}
          onClick={() => copy(content)}
        />
      )}
      {canRegenerate && <ActionButton label="Regenerate" icon={<RefreshCw className="size-[18px]" />} onClick={actions.regenerate} />}
      {canRemember && content && (
        <ActionButton
          label="Remember this"
          disabled={saving}
          icon={saving ? <Spinner className="size-4" /> : <BookmarkPlus className="size-[18px]" />}
          onClick={remember}
        />
      )}
      <p className="ml-1.5 min-w-0 flex-1 truncate text-xs text-muted" title={metaLine(modelLabel, message.usage, stopped, interrupted)}>
        {metaLine(modelLabel, message.usage, stopped, interrupted, false)}
      </p>
    </div>
  )
}
