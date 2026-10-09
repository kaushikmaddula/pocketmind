import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'wouter'
import { useLiveQuery } from 'dexie-react-hooks'
import { Bot, Brain, Columns3, Ellipsis, MessageSquare, Search, Settings, SquarePen } from 'lucide-react'
import { Button, IconButton, Sheet, TextField } from '@/components/ui'
import { cn } from '@/lib/cn'
import { db } from '@/lib/db'
import { relativeTime } from '@/lib/format'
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
          <section key={group.key} className="pt-3 first:pt-1">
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
        title="PocketMind"
        hideClose
        header={
          <div className="flex flex-col gap-2">
            <Button block icon={<SquarePen className="size-4" />} onClick={() => go('/')}>
              New chat
            </Button>
            <TextField
              type="search"
              aria-label="Search chats"
              placeholder="Search chats"
              value={query}
              autoComplete="off"
              enterKeyHint="search"
              onChange={(e) => setQuery(e.target.value)}
              leading={<Search className="size-4 shrink-0 text-muted" />}
            />
          </div>
        }
        footer={
          <div className="-my-1 grid grid-cols-2 gap-x-1">
            <FooterLink
              icon={<Brain className="size-5" />}
              label="Memory"
              detail={memoryCount ? String(memoryCount) : undefined}
              onClick={() => go('/memory')}
            />
            <FooterLink icon={<Bot className="size-5" />} label="Assistants" onClick={() => go('/assistants')} />
            <FooterLink icon={<Columns3 className="size-5" />} label="Compare" onClick={() => go('/compare')} />
            <FooterLink icon={<Settings className="size-5" />} label="Settings" onClick={() => go('/settings')} />
          </div>
        }
      >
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

const ConversationRow = memo(function ConversationRow({ conversation: c, active, snippet, onOpen, onMore }: ConversationRowProps) {
  return (
    <li className="[contain-intrinsic-size:auto_44px] [content-visibility:auto]">
      <div className={cn('flex items-center rounded-xl transition-colors', active ? 'bg-surface-2' : 'hover:bg-surface-2/60 active:bg-surface-2')}>
        <button
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => onOpen(c.id)}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2 pl-3 text-left"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={cn('truncate text-[15px]', active && 'font-medium')}>{c.title}</span>
            {snippet && <span className="truncate text-[13px] text-muted">{snippet}</span>}
          </span>
          <span className="shrink-0 text-xs text-muted">{relativeTime(c.updatedAt)}</span>
        </button>
        <IconButton label="Chat options" icon={<Ellipsis className="size-5 text-muted" />} onClick={() => onMore(c)} />
      </div>
    </li>
  )
})

function FooterLink({ icon, label, detail, onClick }: { icon: ReactNode; label: string; detail?: string; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-xl px-2 text-left text-[15px] transition-colors hover:bg-surface-2/60 active:bg-surface-2"
    >
      <span className="shrink-0 text-muted">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail && <span className="shrink-0 text-sm text-muted">{detail}</span>}
    </button>
  )
}

function Empty({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-6 py-16 text-center">
      <span className="mb-2 flex size-12 items-center justify-center rounded-full bg-surface-2 text-muted">{icon}</span>
      <p className="text-[15px] font-medium">{title}</p>
      <p className="text-sm text-muted">{text}</p>
    </div>
  )
}
