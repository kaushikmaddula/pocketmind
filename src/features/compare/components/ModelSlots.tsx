import { Plus, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { PROVIDERS } from '@/lib/types'
import { shortModelName } from '@/features/chat/modelSelection'
import { MAX_SLOTS, MIN_SLOTS } from '../selection'
import type { Slot } from '../types'

interface ModelSlotsProps {
  slots: Slot[]
  onChange(slotId: string): void
  onRemove(slotId: string): void
  onAdd(): void
}

export function ModelSlots({ slots, onChange, onRemove, onAdd }: ModelSlotsProps) {
  const removable = slots.length > MIN_SLOTS
  return (
    <div
      role="group"
      aria-label="Models to compare"
      className="flex shrink-0 gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {slots.map((slot) => {
        const name = shortModelName(slot.model, slot.model.key)
        return (
          <div key={slot.id} className="flex h-12 max-w-[72%] shrink-0 items-center rounded-2xl border border-border bg-surface md:max-w-72">
            <button
              type="button"
              onClick={() => onChange(slot.id)}
              aria-label={`Change ${name}`}
              className={cn(
                'flex h-full min-w-0 flex-col justify-center rounded-2xl text-left transition active:bg-surface-2',
                removable ? 'pr-1 pl-3.5' : 'px-3.5',
              )}
            >
              <span className="truncate text-[14px] leading-tight font-medium">{name}</span>
              <span className="truncate text-[12px] leading-tight text-muted">{PROVIDERS[slot.model.provider].name}</span>
            </button>
            {removable && (
              <button
                type="button"
                aria-label={`Remove ${name}`}
                title="Remove"
                onClick={() => onRemove(slot.id)}
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition active:bg-surface-2 hover:text-text"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        )
      })}
      {slots.length < MAX_SLOTS && (
        <button
          type="button"
          onClick={onAdd}
          className="flex h-12 shrink-0 items-center gap-1.5 rounded-2xl border border-dashed border-border px-3.5 text-[14px] text-muted transition active:bg-surface-2 hover:text-text"
        >
          <Plus className="size-4" aria-hidden />
          Add model
        </button>
      )}
    </div>
  )
}
