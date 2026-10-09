import { ListGroup } from '@/components/ui'
import { formatCost, formatTokens } from '@/lib/format'
import type { UsageBreakdownItem } from './aggregate'
import { formatShare, plural } from './text'

export function BreakdownList({
  title,
  items,
  nameOf,
  footer,
}: {
  title: string
  items: UsageBreakdownItem[]
  nameOf(key: string): string
  footer?: string
}) {
  return (
    <ListGroup title={title} footer={footer}>
      {items.map((item) => {
        const name = nameOf(item.key)
        return (
          <div key={item.key} className="flex flex-col gap-1.5 px-4 py-3">
            <div className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate text-[16px]" title={name}>
                {name}
              </span>
              <span className="shrink-0 text-[15px] font-medium tabular-nums">{formatCost(item.costUsd)}</span>
            </div>
            <div className="flex items-center gap-3">
              <div
                role="meter"
                aria-label={`${name} share`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(item.share * 100)}
                className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-2"
              >
                <div className="h-full rounded-full bg-accent" style={{ width: `${item.share > 0 ? Math.max(2, item.share * 100) : 0}%` }} />
              </div>
              <span className="w-10 shrink-0 text-right text-[13px] text-muted tabular-nums">{formatShare(item.share)}</span>
            </div>
            <span className="text-[13px] text-muted">
              {plural(item.messages, 'message')} · {formatTokens(item.inputTokens)} in · {formatTokens(item.outputTokens)} out
            </span>
          </div>
        )
      })}
    </ListGroup>
  )
}
