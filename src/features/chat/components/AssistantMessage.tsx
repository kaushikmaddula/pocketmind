import { memo, useEffect, useMemo } from 'react'
import { Link } from 'wouter'
import { Sparkles } from 'lucide-react'
import { cn } from '@/lib/cn'
import { timing } from '@/lib/engine/timing'
import type { Citation, Message } from '@/lib/types'
import { SourcesList } from '@/features/search/SourcesList'
import { useLiveReply } from '../chatStore'
import { healPartialMarkdown } from '../healMarkdown'
import { useSmoothText } from '../hooks/useSmoothText'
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
  /** added during this visit (animates in) */
  fresh: boolean
  actions: MessageActions
}

const NO_CITATIONS: Citation[] = []

/** ChatGPT-style dot shown until the first token arrives; one text line tall so the answer replaces it in place. */
function WaitingDot({ retrying }: { retrying: boolean }) {
  return (
    <div className="flex h-7 items-center gap-2.5" role="status" aria-label={retrying ? 'Retrying' : 'Waiting for reply'}>
      <span className="animate-pulse-dot size-3 rounded-full bg-text" />
      {retrying && <span className="animate-fade-up text-[13px] text-muted">Retrying…</span>}
    </div>
  )
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  modelLabel,
  providerName,
  canRegenerate,
  canRemember,
  fresh,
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
  const { text, revealing } = useSmoothText(content, streaming)
  const writing = streaming || revealing
  // half-received markdown is patched so it doesn't flash raw syntax; finished replies render untouched
  const shown = useMemo(() => (writing ? healPartialMarkdown(text) : text), [text, writing])
  const waiting = streaming && !shown.trim() && !reasoning && images.length === 0
  const ready = status !== 'streaming' && !revealing
  const interrupted = status === 'stopped' && !!message.interrupted
  const painted = streaming && !waiting

  useEffect(() => {
    if (painted) timing.firstPaint(message.id)
  }, [painted, message.id])

  return (
    <article
      data-message-id={message.id}
      className={cn('flex min-w-0 flex-col', fresh && 'animate-fade-up')}
      aria-busy={writing || undefined}
    >
      {reasoning && <ThinkingBlock messageId={message.id} text={reasoning} streaming={streaming} answerStarted={!!text || images.length > 0} />}
      {waiting && <WaitingDot retrying={!!live?.retrying} />}
      {shown && <Markdown text={shown} streaming={writing} />}
      {images.length > 0 && (
        <div className="mt-2">
          <GeneratedImages images={images} onOpen={actions.openImage} />
        </div>
      )}
      {citations.length > 0 && !writing && (
        <div className="animate-fade-up mt-2">
          <SourcesList citations={citations} />
        </div>
      )}
      {status === 'error' && (
        <div className="mt-2">
          <ErrorNotice
            code={message.errorCode}
            message={message.error}
            providerName={providerName}
            onRetry={canRegenerate ? actions.regenerate : undefined}
          />
        </div>
      )}
      <AssistantMeta
        message={message}
        content={content}
        modelLabel={modelLabel}
        ready={ready}
        stopped={status === 'stopped'}
        interrupted={interrupted}
        canRegenerate={canRegenerate && status !== 'error'}
        canContinue={interrupted && canRegenerate}
        canRemember={canRemember && status === 'done'}
        actions={actions}
      />
      {message.memoryUpdated && (
        <Link href="/memory" className="animate-fade-up inline-flex h-10 w-fit items-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1 text-xs font-medium text-muted">
            <Sparkles className="size-3.5 text-accent" aria-hidden />
            Memory updated
          </span>
        </Link>
      )}
    </article>
  )
}, rowPropsEqual)
