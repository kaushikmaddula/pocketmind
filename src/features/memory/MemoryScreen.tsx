import { memo, useCallback, useMemo, useState } from 'react'
import { useLocation } from 'wouter'
import { Brain, ChevronLeft, CircleX, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import { Button, IconButton, ListGroup, ListRow, Screen, ScreenBody, Switch, TextField, TopBar, toast } from '@/components/ui'
import { clearMemories, useMemories } from '@/lib/memory'
import { updateSettings, useSettings } from '@/lib/settings'
import type { Memory } from '@/lib/types'
import { ConfirmSheet } from '@/features/history/ConfirmSheet'
import { filterMemories, MEMORY_SEARCH_THRESHOLD, memoryCountLabel, memoryMeta } from './filter'
import { MemorySheet } from './MemorySheet'

type SheetState = 'edit' | 'add' | 'clear' | null

export function MemoryScreen() {
  const [, navigate] = useLocation()
  const settings = useSettings()
  const memories = useMemories()
  const [query, setQuery] = useState('')
  const [sheet, setSheet] = useState<SheetState>(null)
  const [selected, setSelected] = useState<Memory>()

  const showSearch = (memories?.length ?? 0) > MEMORY_SEARCH_THRESHOLD
  const visible = useMemo(() => filterMemories(memories ?? [], showSearch ? query : ''), [memories, query, showSearch])

  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    else navigate('/', { replace: true })
  }
  const closeSheet = useCallback(() => setSheet(null), [])
  const openAdd = useCallback(() => {
    setSelected(undefined)
    setSheet('add')
  }, [])
  const openEdit = useCallback((memory: Memory) => {
    setSelected(memory)
    setSheet('edit')
  }, [])

  const clearAll = async () => {
    await clearMemories()
    setSheet(null)
    setQuery('')
    toast('All memories cleared')
  }

  const memoryOn = settings?.memoryEnabled ?? true

  return (
    <Screen>
      <TopBar
        left={<IconButton label="Back" icon={<ChevronLeft className="size-6" />} onClick={goBack} />}
        title="Memory"
        right={<IconButton label="Add memory" icon={<Plus className="size-6" />} onClick={openAdd} />}
      />
      <ScreenBody className="pb-safe">
        <div className="flex flex-col gap-6 px-4 pt-2 pb-10">
          <div className="flex gap-3 rounded-2xl bg-surface px-4 py-3.5">
            <Brain className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
            <p className="text-[15px] leading-snug text-muted">
              PocketMind remembers useful things about you to personalize replies. Memories are stored only on this device.
            </p>
          </div>

          {settings && (
            <ListGroup footer={memoryOn ? undefined : "Memory is off. PocketMind won't use or learn anything until you turn it back on."}>
              <ListRow
                label="Memory"
                description="Use what PocketMind knows about you"
                trailing={<Switch label="Memory" checked={memoryOn} onChange={(v) => void updateSettings({ memoryEnabled: v })} />}
              />
              <ListRow
                label="Learn automatically"
                description="Pick up new facts from your chats"
                trailing={
                  <Switch
                    label="Learn automatically"
                    checked={memoryOn && settings.autoMemory}
                    disabled={!memoryOn}
                    onChange={(v) => void updateSettings({ autoMemory: v })}
                  />
                }
              />
            </ListGroup>
          )}

          {memories && memories.length === 0 && <EmptyState onAdd={openAdd} />}

          {memories && memories.length > 0 && (
            <>
              {showSearch && (
                <TextField
                  type="search"
                  aria-label="Search memories"
                  placeholder="Search memories"
                  value={query}
                  autoComplete="off"
                  enterKeyHint="search"
                  onChange={(e) => setQuery(e.target.value)}
                  leading={<Search className="size-[18px] shrink-0 text-muted" />}
                  trailing={
                    query ? (
                      <button
                        type="button"
                        aria-label="Clear search"
                        className="-mr-3.5 flex size-11 shrink-0 items-center justify-center text-muted"
                        onClick={() => setQuery('')}
                      >
                        <CircleX className="size-[18px]" />
                      </button>
                    ) : undefined
                  }
                />
              )}
              {visible.length > 0 ? (
                <ListGroup title={memoryCountLabel(memories.length)}>
                  {visible.map((m) => (
                    <MemoryRow key={m.id} memory={m} onSelect={openEdit} />
                  ))}
                </ListGroup>
              ) : (
                <p className="px-4 py-6 text-center text-[15px] text-muted">No memories match “{query.trim()}”.</p>
              )}
              <ListGroup>
                <ListRow icon={<Trash2 className="size-5" />} label="Clear all memories" danger chevron={false} onClick={() => setSheet('clear')} />
              </ListGroup>
            </>
          )}
        </div>
      </ScreenBody>

      <MemorySheet open={sheet === 'add' || sheet === 'edit'} memory={selected} onClose={closeSheet} />
      <ConfirmSheet
        open={sheet === 'clear'}
        onClose={closeSheet}
        title="Clear all memories?"
        message="PocketMind will forget everything it knows about you. This can't be undone."
        confirmLabel="Clear all"
        onConfirm={clearAll}
      />
    </Screen>
  )
}

const MemoryRow = memo(function MemoryRow({ memory, onSelect }: { memory: Memory; onSelect(memory: Memory): void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(memory)}
      className="flex min-h-[52px] w-full flex-col gap-0.5 px-4 py-3 text-left transition-colors duration-150 [contain-intrinsic-size:auto_64px] [content-visibility:auto] hover:bg-text/4 active:bg-text/8"
    >
      <span className="line-clamp-3 text-[16px] leading-snug break-words">{memory.text}</span>
      <span className="text-[13px] text-muted">{memoryMeta(memory)}</span>
    </button>
  )
})

function EmptyState({ onAdd }: { onAdd(): void }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl bg-surface px-6 py-8 text-center">
      <span className="mb-1 flex size-12 items-center justify-center rounded-full bg-surface-2 text-text">
        <Sparkles className="size-6" aria-hidden />
      </span>
      <h2 className="text-[17px] font-semibold">No memories yet</h2>
      <p className="text-[15px] leading-snug text-muted">
        Tell me things like “I'm vegetarian” or tap “Remember this” on any reply. Useful facts show up here, and you can edit or
        delete them anytime.
      </p>
      <Button variant="secondary" className="mt-2" icon={<Plus className="size-4" />} onClick={onAdd}>
        Add a memory
      </Button>
    </div>
  )
}
