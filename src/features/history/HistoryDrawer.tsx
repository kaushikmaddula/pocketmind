import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useLocation } from 'wouter'
import { useLiveQuery } from 'dexie-react-hooks'
import { Bot, Brain, CircleX, Columns3, Ellipsis, MessageSquare, Search, Settings, SquarePen } from 'lucide-react'
import { IconButton, Sheet, TextField } from '@/components/ui'
import { cn } from '@/lib/cn'
import { db } from '@/lib/db'
import { useMemoryCount } from '@/lib/memory'
import type { Conversation } from '@/lib/types'
import { ConversationActions, type ConversationSheet } from './ConversationActions'
import { groupConversations } from './grouping'
import { filterConversations, searchMessages } from './search'

export interface HistoryDrawerProps {
  open: boolean
  onClose(): void
  /** id of the conversation currently shown */
  activeId?: string
}

const SEARCH_DEBOUNCE_MS = 200

function listConversations(): Promise<Conversation[]> {
  return db.conversations.orderBy('updatedAt').reverse().toArray()
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}

/** Sheet re-runs its focus effect whenever onClose changes identity, so keep it stable. */
function useStableCallback(fn: () => void): () => void {
  const ref = useRef(fn)
  useLayoutEffect(() => {
    ref.current = fn
  })
  return useCallback(() => ref.current(), [])
}

/** Left slide-over: New chat, search, conversation list (pinned / today / yesterday / 7 days / older), links to Memory, Assistants, Compare + Settings. */
export function HistoryDrawer({ open, onClose, activeId }: HistoryDrawerProps) {
  const [, navigate] = useLocation()
  const close = useStableCallback(onClose)
  const [query, setQuery] = useState('')
  const search = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS)
  const [target, setTarget] = useState<Conversation>()
  const [sheet, setSheet] = useState<ConversationSheet | null>(null)

  const conversations = useLiveQuery(listConversations, [])
  const messageMatches = useLiveQuery(() => (search ? searchMessages(search) : undefined), [search])
  const memoryCount = useMemoryCount()

  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  const visible = useMemo(
    () => (conversations ? filterConversations(conversations, search, messageMatches) : undefined),
    [conversations, search, messageMatches],
  )
  const groups = useMemo(() => (visible ? groupConversations(visible) : []), [visible])
  const searching = !!search && !messageMatches

  const go = useCallback(
    (path: string) => {
      close()
      navigate(path)
    },
    [close, navigate],
  )

  const openChat = useCallback(
    (id: string) => {
      if (id === activeId) close()
      else go(`/c/${id}`)
    },
    [activeId, close, go],
  )

  const showActions = useCallback((c: Conversation) => {
    setTarget(c)
    setSheet('menu')
  }, [])

  const liveTarget = target && (conversations?.find((c) => c.id === target.id) ?? target)

  let body: ReactNode = null
  if (conversations?.length === 0) {
    body = <Empty icon={<MessageSquare className="size-6" />} title="No chats yet" text="Start a new chat and it will show up here." />
  } else if (groups.length) {
    body = (
      <nav aria-label="Chats" className="px-2 pb-3">
        {groups.map((group) => (
          <section key={group.key} className="pt-4 first:pt-2">
            <h3 className="px-3 pb-1 text-[13px] font-medium text-muted">{group.label}</h3>
            <ul>
              {group.items.map((c) => (
                <ConversationRow
                  key={c.id}
                  conversation={c}
                  active={c.id === activeId}
                  snippet={search ? messageMatches?.get(c.id) : undefined}
                  onOpen={openChat}
                  onMore={showActions}
                />
              ))}
            </ul>
          </section>
        ))}
      </nav>
    )
  } else if (conversations && search && !searching) {
    body = <Empty icon={<Search className="size-6" />} title="No matches" text={`No chats mention “${search}”.`} />
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={close}
        side="left"
        ariaLabel="PocketMind"
        hideClose
        header={
          <div className="pt-3">
            <TextField
              type="search"
              aria-label="Search chats"
              placeholder="Search chats"
              value={query}
              autoComplete="off"
              enterKeyHint="search"
              onChange={(e) => setQuery(e.target.value)}
              leading={<Search className="size-[18px] shrink-0 text-muted" />}
              trailing={query ? <ClearButton onClick={() => setQuery('')} /> : undefined}
            />
          </div>
        }
        footer={
          <div className="-mx-4 -mt-2 -mb-1 border-t border-border px-2 pt-1.5">
            <NavRow icon={<Settings className="size-5" />} label="Settings" onClick={() => go('/settings')} />
          </div>
        }
      >
        {!query && (
          <div className="flex flex-col px-2 pt-1 pb-2">
            <NavRow icon={<SquarePen className="size-5" />} label="New chat" onClick={() => go('/')} />
            <NavRow icon={<Bot className="size-5" />} label="Assistants" onClick={() => go('/assistants')} />
            <NavRow icon={<Columns3 className="size-5" />} label="Compare" onClick={() => go('/compare')} />
            <NavRow
              icon={<Brain className="size-5" />}
              label="Memory"
              detail={memoryCount ? String(memoryCount) : undefined}
              onClick={() => go('/memory')}
            />
          </div>
        )}
        {body}
      </Sheet>
      <ConversationActions conversation={liveTarget} sheet={sheet} onSheet={setSheet} activeId={activeId} />
    </>
  )
}

interface ConversationRowProps {
  conversation: Conversation
  active: boolean
  snippet?: string
  onOpen(id: string): void
  onMore(conversation: Conversation): void
}

const LONG_PRESS_MS = 450

/** Touch-and-hold (or right-click) opens the row's actions, like ChatGPT. */
function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    clearTimeout(timer.current)
    start.current = null
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  return {
    fired,
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        fired.current = false
        if (e.pointerType === 'mouse') return
        start.current = { x: e.clientX, y: e.clientY }
        timer.current = setTimeout(() => {
          fired.current = true
          start.current = null
          navigator.vibrate?.(10)
          onLongPress()
        }, LONG_PRESS_MS)
      },
      onPointerMove: (e: PointerEvent) => {
        const s = start.current
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) cancel()
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onContextMenu: (e: MouseEvent) => {
        e.preventDefault()
        if (fired.current) return
        cancel()
        onLongPress()
      },
    },
  }
}

const ConversationRow = memo(function ConversationRow({ conversation: c, active, snippet, onOpen, onMore }: ConversationRowProps) {
  const { fired, handlers } = useLongPress(() => onMore(c))
  return (
    <li className="[contain-intrinsic-size:auto_44px] [content-visibility:auto]">
      <div
        className={cn(
          'group flex items-center rounded-xl transition-colors duration-150',
          active ? 'bg-text/8' : 'hover:bg-text/4 active:bg-text/8',
        )}
      >
        <button
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => {
            if (fired.current) {
              fired.current = false
              return
            }
            onOpen(c.id)
          }}
          {...handlers}
          className="flex min-h-11 min-w-0 flex-1 items-center py-2 pl-3 text-left select-none [-webkit-touch-callout:none]"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={cn('truncate text-[15px] leading-snug', active && 'font-medium')}>{c.title}</span>
            {snippet && <span className="truncate text-[13px] leading-snug text-muted">{snippet}</span>}
          </span>
        </button>
        <IconButton
          label="Chat options"
          className={cn(
            'text-muted',
            !active && 'pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100',
          )}
          icon={<Ellipsis className="size-[18px]" />}
          onClick={() => onMore(c)}
        />
      </div>
    </li>
  )
})

function ClearButton({ onClick }: { onClick(): void }) {
  return (
    <button type="button" aria-label="Clear search" className="-mr-3.5 flex size-11 shrink-0 items-center justify-center text-muted" onClick={onClick}>
      <CircleX className="size-[18px]" />
    </button>
  )
}

function NavRow({ icon, label, detail, onClick }: { icon: ReactNode; label: string; detail?: string; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors duration-150 hover:bg-text/4 active:bg-text/8"
    >
      <span className="shrink-0 text-text">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail && <span className="shrink-0 text-[13px] text-muted tabular-nums">{detail}</span>}
    </button>
  )
}

function Empty({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-6 py-12 text-center">
      <span className="mb-2 flex size-12 items-center justify-center rounded-full bg-surface-2 text-muted">{icon}</span>
      <p className="text-[15px] font-medium">{title}</p>
      <p className="text-sm text-muted">{text}</p>
    </div>
  )
}
