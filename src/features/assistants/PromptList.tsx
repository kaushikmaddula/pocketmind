import { memo } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { ListGroup, ListRow } from '@/components/ui'
import { useSavedPrompts } from '@/lib/assistants'
import type { SavedPrompt } from '@/lib/types'
import { oneLine } from './format'

/** Prompts tab: hint card + saved prompts (+ New). */
export function PromptList({ onOpen }: { onOpen(prompt?: SavedPrompt): void }) {
  const prompts = useSavedPrompts()
  return (
    <>
      <div className="flex items-center gap-3 rounded-2xl bg-surface p-4">
        <kbd className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 font-mono text-[17px] font-semibold text-accent">/</kbd>
        <p className="text-[15px] leading-snug text-muted">Type / in a chat to use a prompt.</p>
      </div>
      {prompts && (
        <ListGroup title="Saved prompts" footer={prompts.length ? undefined : 'Save text you send often, like “Fix my grammar:” or a long brief.'}>
          {prompts.map((p) => (
            <PromptRow key={p.id} prompt={p} onOpen={onOpen} />
          ))}
          <ListRow icon={<Plus className="size-5" />} label={<span className="text-accent">New prompt</span>} chevron={false} onClick={() => onOpen()} />
        </ListGroup>
      )}
    </>
  )
}

const PromptRow = memo(function PromptRow({ prompt, onOpen }: { prompt: SavedPrompt; onOpen(prompt: SavedPrompt): void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(prompt)}
      className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-surface-2/60 active:bg-surface-2"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[16px]">{prompt.title}</span>
        <span className="truncate text-[13px] leading-snug text-muted">{oneLine(prompt.text)}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted" />
    </button>
  )
})
