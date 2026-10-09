import { useState } from 'react'
import { BookmarkPlus, Check, Copy, RefreshCw } from 'lucide-react'
import type { Message } from '@/lib/types'
import { Spinner } from '@/components/ui'
import { useCopy } from '../hooks/useCopy'
import type { MessageActions } from '../messageActions'
import { metaLine } from '../messageUtils'
import { ActionButton } from './ActionButton'

interface AssistantMetaProps {
  message: Message
  content: string
  modelLabel: string
  stopped: boolean
  interrupted: boolean
  canRegenerate: boolean
  canRemember: boolean
  actions: MessageActions
}

export function AssistantMeta({ message, content, modelLabel, stopped, interrupted, canRegenerate, canRemember, actions }: AssistantMetaProps) {
  const [copied, copy] = useCopy()
  const [saving, setSaving] = useState(false)

  const remember = () => {
    setSaving(true)
    void actions.remember(message).finally(() => setSaving(false))
  }

  return (
    <div className="-mr-2.5 flex min-h-11 items-center gap-2">
      <p className="min-w-0 flex-1 truncate text-[13px] text-muted">{metaLine(modelLabel, message.usage, stopped, interrupted)}</p>
      <div className="flex shrink-0 items-center">
        {content && (
          <ActionButton
            label={copied ? 'Copied' : 'Copy'}
            icon={copied ? <Check className="size-[18px] text-success" /> : <Copy className="size-[18px]" />}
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
      </div>
    </div>
  )
}
