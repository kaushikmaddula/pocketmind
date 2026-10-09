import { useState } from 'react'
import { Brain, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Markdown } from '@/features/chat/components/LazyMarkdown'

/** Collapsed-by-default reasoning. */
export function ThinkingDisclosure({ text, active }: { text: string; active: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-1 flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="-ml-2 flex h-11 w-fit items-center gap-1.5 rounded-xl px-2 text-[14px] text-muted transition active:bg-surface-2"
      >
        <Brain className="size-4" aria-hidden />
        <span className={cn(active && 'animate-pulse')}>{active ? 'Thinking…' : 'Thinking'}</span>
        <ChevronDown className={cn('size-4 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="mb-2 border-l-2 border-border pl-3 text-muted">
          <Markdown text={text} className="markdown-sm" />
        </div>
      )}
    </div>
  )
}
