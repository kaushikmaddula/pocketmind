import { memo } from 'react'
import { Link } from 'wouter'
import { Play, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui'
import type { Citation, Message } from '@/lib/types'
import { SourcesList } from '@/features/search/SourcesList'
import { useLiveReply } from '../chatStore'
import type { MessageActions } from '../messageActions'
import { rowPropsEqual } from '../messageUtils'
import { AssistantMeta } from './AssistantMeta'
import { ErrorNotice } from './ErrorNotice'
import { GeneratedImages } from './GeneratedImages'
import { Markdown } from './LazyMarkdown'
import { ThinkingBlock } from './ThinkingBlock'

export interface AssistantMessageProps {
  message: Message
  modelLabel: string
  providerName: string
  /** last message and nothing streaming */
  canRegenerate: boolean
  canRemember: boolean
  actions: MessageActions
}

const NO_CITATIONS: Citation[] = []

function TypingDots() {
  return (
    <span className="chat-dots" role="status" aria-label="Waiting for reply">
      <span />
      <span />
      <span />
    </span>
  )
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  modelLabel,
  providerName,
  canRegenerate,
  canRemember,
  actions,
}: AssistantMessageProps) {
  const live = useLiveReply(message.conversationId, message.id)
  const streaming = message.status === 'streaming' && !!live && !live.finished
  // A 'streaming' row with no live reply was interrupted (e.g. app reload).
  const status = message.status === 'streaming' && !live ? 'stopped' : message.status
  const content = live ? live.content : message.content
  const reasoning = live ? live.reasoning : (message.reasoning ?? '')
  const images = live ? live.images : (message.images ?? [])
  const citations = live ? live.citations : (message.citations ?? NO_CITATIONS)
  const waiting = streaming && !content && !reasoning && images.length === 0
  const settled = status !== 'streaming'
  const interrupted = status === 'stopped' && !!message.interrupted

  return (
    <article className="flex flex-col gap-1" aria-busy={streaming || undefined}>
      {reasoning && <ThinkingBlock text={reasoning} streaming={streaming} answerStarted={!!content || images.length > 0} />}
      {waiting && <TypingDots />}
      {content && <Markdown text={content} streaming={streaming} />}
      {images.length > 0 && (
        <div className="mt-1">
          <GeneratedImages images={images} onOpen={actions.openImage} />
        </div>
      )}
      {citations.length > 0 && (
        <div className="mt-1">
          <SourcesList citations={citations} />
        </div>
      )}
      {interrupted && canRegenerate && (
        <div className="mt-1 flex items-center gap-3 rounded-2xl border border-border bg-surface py-1.5 pr-1.5 pl-3.5">
          <p className="min-w-0 flex-1 text-[14px] leading-snug text-muted">The reply was cut off.</p>
          <Button variant="secondary" icon={<Play className="size-4" />} onClick={() => actions.continueReply(message.id)}>
            Continue
          </Button>
        </div>
      )}
      {status === 'error' && (
        <div className="mt-1">
          <ErrorNotice
            code={message.errorCode}
            message={message.error}
            providerName={providerName}
            onRetry={canRegenerate ? actions.regenerate : undefined}
          />
        </div>
      )}
      {settled && (
        <AssistantMeta
          message={message}
          content={content}
          modelLabel={modelLabel}
          stopped={status === 'stopped'}
          interrupted={interrupted}
          canRegenerate={canRegenerate && status !== 'error'}
          canRemember={canRemember && status === 'done'}
          actions={actions}
        />
      )}
      {message.memoryUpdated && (
        <Link href="/memory" className="-mt-1 inline-flex h-11 w-fit items-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-muted">
            <Sparkles className="size-3.5 text-accent" aria-hidden />
            Memory updated
          </span>
        </Link>
      )}
    </article>
  )
}, rowPropsEqual)
