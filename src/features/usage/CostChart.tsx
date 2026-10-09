import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ListGroup } from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatCost } from '@/lib/format'
import { dayKey, type UsageBucket, type UsageSummary } from './aggregate'
import { plural } from './text'

function bucketLabel(b: UsageBucket, size: UsageSummary['bucketSize'], long: boolean): string {
  const d = new Date(b.start)
  if (size === 'month') return d.toLocaleDateString(undefined, { month: long ? 'long' : 'short', year: 'numeric' })
  if (!long && b.key === dayKey(Date.now())) return 'Today'
  return d.toLocaleDateString(undefined, long ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' })
}

/** Bars are pure divs: tap or drag across to inspect a day, arrow keys when focused. */
export function CostChart({ buckets, bucketSize }: Pick<UsageSummary, 'buckets' | 'bucketSize'>) {
  const [selected, setSelected] = useState<number | null>(null)
  const [focusIndex, setFocusIndex] = useState(Math.max(0, buckets.length - 1))
  const barsRef = useRef<HTMLDivElement>(null)

  const maxCost = Math.max(0, ...buckets.map((b) => b.costUsd))
  const byCost = maxCost > 0
  const max = byCost ? maxCost : Math.max(0, ...buckets.map((b) => b.messages))
  const n = buckets.length
  const title = `${bucketSize === 'day' ? 'Daily' : 'Monthly'} ${byCost ? 'cost' : 'messages'}`
  const sel = selected === null ? undefined : buckets[selected]

  const select = (i: number) => {
    const next = Math.min(n - 1, Math.max(0, i))
    setSelected(next)
    setFocusIndex(next)
    return next
  }

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const rect = barsRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || n === 0) return
    select(Math.floor(((e.clientX - rect.left) / rect.width) * n))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const moves: Record<string, number> = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: n - 1 }
    const target = moves[e.key]
    if (target === undefined) return
    e.preventDefault()
    const next = select(target)
    barsRef.current?.querySelectorAll('button')[next]?.focus()
  }

  const tooltipPos = selected === null ? 0 : ((selected + 0.5) / n) * 100
  const first = buckets[0]
  const last = buckets[n - 1]

  return (
    <ListGroup title={title}>
      <div className="flex flex-col gap-2 p-4">
        <div className="relative h-12">
          {sel ? (
            <div
              className="absolute top-0 flex flex-col rounded-xl bg-surface-2 px-3 py-1.5 whitespace-nowrap shadow-lg"
              style={{ left: `${tooltipPos}%`, transform: `translateX(-${tooltipPos}%)` }}
            >
              <span className="text-[12px] text-muted">{bucketLabel(sel, bucketSize, true)}</span>
              <span className="text-[15px] font-semibold tabular-nums">
                {formatCost(sel.costUsd)} <span className="font-normal text-muted">· {plural(sel.messages, 'message')}</span>
              </span>
            </div>
          ) : (
            <p className="pt-3 text-[13px] text-muted">Tap a bar to see its cost</p>
          )}
        </div>
        <div
          ref={barsRef}
          role="group"
          aria-label={title}
          className={cn('flex h-36 touch-pan-y items-end', n <= 10 ? 'gap-2' : n <= 40 ? 'gap-[3px]' : 'gap-px')}
          onPointerDown={pick}
          onPointerMove={pick}
        >
          {buckets.map((b, i) => {
            const value = byCost ? b.costUsd : b.messages
            const pct = max > 0 ? (value / max) * 100 : 0
            return (
              <button
                key={b.key}
                type="button"
                tabIndex={i === focusIndex ? 0 : -1}
                aria-pressed={selected === i}
                aria-label={`${bucketLabel(b, bucketSize, true)}: ${formatCost(b.costUsd)}, ${plural(b.messages, 'message')}`}
                className="flex h-full min-w-0 flex-1 items-end rounded-t-[3px]"
                onClick={() => select(i)}
                onKeyDown={(e) => onKeyDown(e, i)}
              >
                <span
                  className={cn(
                    'w-full rounded-t-[3px] transition-colors duration-150',
                    value === 0 ? 'bg-border' : selected === null || selected === i ? 'bg-accent' : 'bg-accent/35',
                  )}
                  style={{ height: value > 0 ? `max(3px, ${pct}%)` : '2px' }}
                />
              </button>
            )
          })}
        </div>
        {n <= 7 ? (
          <div className="flex gap-2" aria-hidden>
            {buckets.map((b) => (
              <span key={b.key} className="min-w-0 flex-1 truncate text-center text-[11px] text-muted">
                {bucketSize === 'day' ? new Date(b.start).toLocaleDateString(undefined, { weekday: 'short' }) : bucketLabel(b, bucketSize, false)}
              </span>
            ))}
          </div>
        ) : (
          first &&
          last && (
            <div className="flex justify-between text-[11px] text-muted" aria-hidden>
              <span>{bucketLabel(first, bucketSize, false)}</span>
              <span>{bucketLabel(last, bucketSize, false)}</span>
            </div>
          )
        )}
      </div>
    </ListGroup>
  )
}
