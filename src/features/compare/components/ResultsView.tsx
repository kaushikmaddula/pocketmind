import { useCallback, useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { ApiKeys } from '@/lib/types'
import { shortModelName } from '@/features/chat/modelSelection'
import type { Slot } from '../types'
import { ResultCard } from './ResultCard'

interface ResultsViewProps {
  slots: Slot[]
  prompt: string
  keys: ApiKeys
  onEditPrompt(): void
}

/** Phones: swipeable scroll-snap carousel with a pager. ≥768px: equal-width columns. */
export function ResultsView({ slots, prompt, keys, onEditPrompt }: ResultsViewProps) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const count = slots.length
  const index = Math.min(active, count - 1)

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    let frame = 0
    const update = () => {
      frame = 0
      const center = el.scrollLeft + el.clientWidth / 2
      let best = 0
      let bestDistance = Infinity
      Array.from(el.children).forEach((child, i) => {
        const c = child as HTMLElement
        const distance = Math.abs(c.offsetLeft + c.offsetWidth / 2 - center)
        if (distance < bestDistance) {
          best = i
          bestDistance = distance
        }
      })
      setActive(best)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])

  const goTo = useCallback((i: number) => {
    const el = scrollerRef.current
    const card = el?.children[i] as HTMLElement | undefined
    if (!el || !card) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ left: card.offsetLeft - (el.clientWidth - card.offsetWidth) / 2, behavior: reduced ? 'auto' : 'smooth' })
  }, [])

  // Bring a model added after the run into view.
  const prevCount = useRef(count)
  useEffect(() => {
    if (count > prevCount.current) goTo(count - 1)
    prevCount.current = count
  }, [count, goTo])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-start gap-1 px-4 pb-2">
        <p className="min-w-0 flex-1 rounded-2xl bg-surface-2 px-3.5 py-2.5 text-[15px] leading-snug" title={prompt}>
          <span className="line-clamp-2 break-words">{prompt}</span>
        </p>
        <IconButton label="Edit prompt" icon={<Pencil className="size-[18px]" />} onClick={onEditPrompt} />
      </div>

      <div
        ref={scrollerRef}
        role="region"
        aria-roledescription="carousel"
        aria-label="Answers"
        className="relative flex min-h-0 flex-1 snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain px-[4%] [scrollbar-width:none] md:grid md:snap-none md:auto-cols-fr md:grid-flow-col md:grid-rows-[minmax(0,1fr)] md:gap-3 md:overflow-visible md:px-4 md:pb-2 [&::-webkit-scrollbar]:hidden"
      >
        {slots.map((slot, i) => (
          <ResultCard key={slot.id} slot={slot} index={i} count={count} prompt={prompt} hasKey={!!keys[slot.model.provider]} />
        ))}
      </div>

      <Pager count={count} index={index} labels={slots.map((s) => shortModelName(s.model, s.model.key))} onSelect={goTo} />
    </div>
  )
}

function Pager({ count, index, labels, onSelect }: { count: number; index: number; labels: string[]; onSelect(i: number): void }) {
  return (
    <div className="flex shrink-0 items-center justify-center gap-2 md:hidden">
      <span className="text-[13px] text-muted tabular-nums" aria-live="polite">
        {index + 1} / {count}
      </span>
      <div className="flex">
        {labels.map((label, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Show ${label}`}
            aria-current={i === index}
            onClick={() => onSelect(i)}
            className="flex h-11 w-7 items-center justify-center"
          >
            <span className={cn('h-2 rounded-full transition-all duration-200', i === index ? 'w-5 bg-accent' : 'w-2 bg-border')} />
          </button>
        ))}
      </div>
    </div>
  )
}
