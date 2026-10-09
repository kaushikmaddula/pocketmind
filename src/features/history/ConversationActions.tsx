import { useCallback, useEffect, useId, useState } from 'react'
import { useLocation } from 'wouter'
import { Pencil, Pin, PinOff, Trash } from 'lucide-react'
import { Button, ListRow, Sheet, TextField, toast } from '@/components/ui'
import { db, deleteConversation } from '@/lib/db'
import type { Conversation } from '@/lib/types'
import { stopReply } from '@/features/chat/chatController'
import { ConfirmSheet } from './ConfirmSheet'

export type ConversationSheet = 'menu' | 'rename' | 'delete'

export interface ConversationActionsProps {
  conversation?: Conversation
  sheet: ConversationSheet | null
  onSheet(sheet: ConversationSheet | null): void
  activeId?: string
}

const TITLE_MAX_CHARS = 80

/** Pin / Rename / Delete sheets for one conversation in the history drawer. */
export function ConversationActions({ conversation, sheet, onSheet, activeId }: ConversationActionsProps) {
  const [, navigate] = useLocation()
  const [draft, setDraft] = useState('')
  const inputId = useId()
  const close = useCallback(() => onSheet(null), [onSheet])

  useEffect(() => {
    if (sheet !== 'rename') return
    // after the sheet has taken focus
    const t = setTimeout(() => (document.getElementById(inputId) as HTMLInputElement | null)?.select(), 80)
    return () => clearTimeout(t)
  }, [sheet, inputId])

  if (!conversation) return null
  const { id, pinned } = conversation

  const togglePin = () => {
    close()
    void db.conversations.update(id, { pinned: !pinned })
  }

  const startRename = () => {
    setDraft(conversation.title)
    onSheet('rename')
  }

  const saveTitle = async () => {
    const title = draft.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX_CHARS)
    if (!title) return
    close()
    if (title !== conversation.title) await db.conversations.update(id, { title })
  }

  const remove = async () => {
    try {
      // Stop a reply in flight first: otherwise the stream keeps running after its chat is gone, burning API quota.
      stopReply(id)
      await deleteConversation(id)
      close()
      if (id === activeId) navigate('/', { replace: true })
      toast('Chat deleted')
    } catch {
      toast("Couldn't delete this chat", { kind: 'error' })
    }
  }

  return (
    <>
      <Sheet open={sheet === 'menu'} onClose={close} title={conversation.title}>
        <div className="px-4 pt-1 pb-3">
          <div className="divide-y divide-text/8 overflow-hidden rounded-2xl bg-surface-2">
            <ListRow
              icon={pinned ? <PinOff className="size-5" /> : <Pin className="size-5" />}
              label={pinned ? 'Unpin' : 'Pin'}
              onClick={togglePin}
              chevron={false}
            />
            <ListRow icon={<Pencil className="size-5" />} label="Rename" onClick={startRename} chevron={false} />
            <ListRow icon={<Trash className="size-5" />} label="Delete" danger onClick={() => onSheet('delete')} chevron={false} />
          </div>
        </div>
      </Sheet>

      <Sheet open={sheet === 'rename'} onClose={close} title="Rename chat">
        <form
          className="flex flex-col gap-3 px-4 pt-1 pb-3"
          onSubmit={(e) => {
            e.preventDefault()
            void saveTitle()
          }}
        >
          <TextField
            id={inputId}
            aria-label="Chat title"
            value={draft}
            maxLength={TITLE_MAX_CHARS}
            enterKeyHint="done"
            autoComplete="off"
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button type="submit" block disabled={!draft.trim()}>
            Save
          </Button>
        </form>
      </Sheet>

      <ConfirmSheet
        open={sheet === 'delete'}
        onClose={close}
        title="Delete chat?"
        message={
          <>
            “{conversation.title}” and all its messages will be deleted from this device. Memories learned from it are kept.
          </>
        }
        confirmLabel="Delete chat"
        onConfirm={remove}
      />
    </>
  )
}
