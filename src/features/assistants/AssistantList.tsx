import { memo } from 'react'
import { ChevronRight, Cpu, Plus } from 'lucide-react'
import { ListGroup, ListRow } from '@/components/ui'
import { useAssistants } from '@/lib/assistants'
import { useModel } from '@/lib/catalog'
import { cn } from '@/lib/cn'
import type { Assistant } from '@/lib/types'
import { firstLine, modelLabel } from './format'

export function AssistantAvatar({ emoji, size = 'md' }: { emoji: string; size?: 'md' | 'lg' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 leading-none select-none',
        size === 'md' ? 'size-10 text-[22px]' : 'size-16 text-[34px]',
      )}
    >
      {emoji}
    </span>
  )
}

/** Assistants tab: the user's assistants (+ New) and the read-only built-ins. */
export function AssistantList({ onOpen }: { onOpen(assistant?: Assistant): void }) {
  const assistants = useAssistants()
  if (!assistants) return null
  const mine = assistants.filter((a) => !a.builtIn)
  const builtIns = assistants.filter((a) => a.builtIn)

  return (
    <>
      <ListGroup
        title="Your assistants"
        footer={mine.length ? undefined : 'Save instructions, a model and settings you use often, then start a chat with them in one tap.'}
      >
        {mine.map((a) => (
          <AssistantRow key={a.id} assistant={a} onOpen={onOpen} />
        ))}
        <ListRow icon={<Plus className="size-5 text-accent" />} label={<span className="font-medium text-accent">New assistant</span>} chevron={false} onClick={() => onOpen()} />
      </ListGroup>
      {builtIns.length > 0 && (
        <ListGroup title="Built-in" footer="Built-ins are read-only. Duplicate one to make it your own.">
          {builtIns.map((a) => (
            <AssistantRow key={a.id} assistant={a} onOpen={onOpen} />
          ))}
        </ListGroup>
      )}
    </>
  )
}

const AssistantRow = memo(function AssistantRow({ assistant, onOpen }: { assistant: Assistant; onOpen(assistant: Assistant): void }) {
  const model = useModel(assistant.modelKey)
  return (
    <button
      type="button"
      onClick={() => onOpen(assistant)}
      className="flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-text/4 active:bg-text/8"
    >
      <AssistantAvatar emoji={assistant.emoji} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[16px] leading-snug">{assistant.name}</span>
        <span className="truncate text-[13px] leading-snug text-muted">{firstLine(assistant.instructions) || 'No instructions'}</span>
        {assistant.modelKey && (
          <span className="flex min-w-0 items-center gap-1 text-[12px] text-muted">
            <Cpu className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{modelLabel(model, assistant.modelKey)}</span>
          </span>
        )}
      </span>
      <ChevronRight className="-mr-1 size-[18px] shrink-0 text-muted/70" aria-hidden />
    </button>
  )
})
