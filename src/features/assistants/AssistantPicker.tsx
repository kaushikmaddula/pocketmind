import type { ReactNode } from 'react'
import { Link } from 'wouter'
import { Settings2, Sparkles } from 'lucide-react'
import { useAssistants } from '@/lib/assistants'
import { cn } from '@/lib/cn'
import type { Assistant } from '@/lib/types'

export interface AssistantPickerProps {
  selectedId?: string
  /** undefined = plain chat (no assistant) */
  onSelect(assistant: Assistant | undefined): void
}

const chip = 'flex h-11 max-w-[14rem] shrink-0 snap-start items-center gap-2 rounded-full border px-4 text-[15px] transition active:scale-[0.97]'
const idle = 'border-border bg-surface hover:bg-surface-2'
const selectedChip = 'border-accent/40 bg-accent/15 font-medium text-accent'

/** Horizontal chip row for the new-chat empty state, ending with a "Manage" chip → /assistants. */
export function AssistantPicker({ selectedId, onSelect }: AssistantPickerProps) {
  const assistants = useAssistants()
  return (
    <div className="w-full snap-x snap-proximity scroll-px-4 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div role="group" aria-label="Assistant" className="mx-auto flex w-max gap-2 px-4 py-0.5">
        <Chip selected={!selectedId} icon={<Sparkles className="size-4" aria-hidden />} label="Default" onClick={() => onSelect(undefined)} />
        {assistants?.map((a) => (
          <Chip
            key={a.id}
            selected={a.id === selectedId}
            icon={<span className="text-[18px] leading-none" aria-hidden>{a.emoji}</span>}
            label={a.name}
            onClick={() => onSelect(a)}
          />
        ))}
        <Link href="/assistants" className={cn(chip, idle, 'text-muted')}>
          <Settings2 className="size-4" aria-hidden />
          Manage
        </Link>
      </div>
    </div>
  )
}

function Chip({ selected, icon, label, onClick }: { selected: boolean; icon: ReactNode; label: string; onClick(): void }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick} className={cn(chip, selected ? selectedChip : cn(idle, 'text-text'))}>
      {icon}
      <span className="truncate">{label}</span>
    </button>
  )
}
