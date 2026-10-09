import { useEffect, useRef, useState } from 'react'
import { Brain, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Markdown } from './LazyMarkdown'

interface ThinkingBlockProps {
  text: string
  streaming: boolean
  /** the visible answer has started; the block collapses unless the user opened it */
  answerStarted: boolean
}

export function ThinkingBlock({ text, streaming, answerStarted }: ThinkingBlockProps) {
  const thinking = streaming && !answerStarted
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? thinking
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = bodyRef.current
    if (el && thinking) el.scrollTop = el.scrollHeight
  }, [text, thinking])

  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        className="-ml-2 flex h-11 w-fit items-center gap-1.5 rounded-xl px-2 text-[15px] text-muted transition active:bg-surface-2"
      >
        <Brain className="size-4" aria-hidden />
        <span className={cn(thinking && 'animate-pulse')}>{thinking ? 'Thinking…' : 'Thought process'}</span>
        <ChevronDown className={cn('size-4 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div
          ref={bodyRef}
          className={cn('mb-2 border-l-2 border-border pl-3 text-muted', thinking && 'max-h-48 overflow-y-auto overscroll-contain')}
        >
          <Markdown text={text} className="markdown-sm" />
        </div>
      )}
    </div>
  )
}
