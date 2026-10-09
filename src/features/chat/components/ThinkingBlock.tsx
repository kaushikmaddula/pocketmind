import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'
import { thoughtDuration } from '../chatStore'
import { healPartialMarkdown } from '../healMarkdown'
import { Markdown } from './LazyMarkdown'

interface ThinkingBlockProps {
  messageId: string
  text: string
  streaming: boolean
  /** the visible answer has started */
  answerStarted: boolean
}

export function thoughtLabel(ms: number | undefined): string {
  if (ms === undefined) return 'Thought process'
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `Thought for ${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `Thought for ${minutes}m${rest ? ` ${rest}s` : ''}`
}

/** "Thinking" (shimmering) while reasoning streams, then a collapsed "Thought for Ns" row. Tap to read it. */
export function ThinkingBlock({ messageId, text, streaming, answerStarted }: ThinkingBlockProps) {
  const thinking = streaming && !answerStarted
  const [open, setOpen] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = bodyRef.current
    if (el && open && thinking) el.scrollTop = el.scrollHeight
  }, [text, open, thinking])

  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group relative -ml-1 flex h-7 w-fit items-center gap-1 rounded-lg px-1 text-[15px] text-muted transition-colors after:absolute after:-inset-x-1 after:-inset-y-1.5 hover:text-text"
      >
        {thinking ? (
          <span className="text-shimmer font-medium" role="status">
            Thinking
          </span>
        ) : (
          <span>{thoughtLabel(thoughtDuration(messageId))}</span>
        )}
        <ChevronRight className={cn('size-4 transition-transform duration-200', open && 'rotate-90')} aria-hidden />
      </button>
      {open && (
        <div
          ref={bodyRef}
          className={cn(
            'animate-fade-up mt-1.5 mb-2 border-l-2 border-border pl-3.5 text-muted',
            thinking && 'max-h-48 overflow-y-auto overscroll-contain',
          )}
        >
          <Markdown text={thinking ? healPartialMarkdown(text) : text} className="markdown-sm" />
        </div>
      )}
    </div>
  )
}
