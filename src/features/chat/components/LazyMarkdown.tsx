import { lazy, Suspense } from 'react'
import { cn } from '@/lib/cn'
import type { MarkdownProps } from './Markdown'

// The markdown stack (KaTeX, highlight.js, micromark) is most of the bundle; keep it off the critical path.
const loadMarkdown = () => import('./Markdown')
const MarkdownImpl = lazy(() => loadMarkdown().then((m) => ({ default: m.Markdown })))

if (typeof window !== 'undefined') {
  const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1200))
  idle(() => void loadMarkdown())
}

export function Markdown(props: MarkdownProps) {
  return (
    <Suspense fallback={<div className={cn('whitespace-pre-wrap break-words', props.className)}>{props.text}</div>}>
      <MarkdownImpl {...props} />
    </Suspense>
  )
}
