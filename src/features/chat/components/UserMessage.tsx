import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BookmarkPlus, Check, Copy, FileText, Pencil } from 'lucide-react'
import type { Message } from '@/lib/types'
import { cn } from '@/lib/cn'
import { Spinner } from '@/components/ui'
import { formatBytes } from '../attachments'
import { useCopy } from '../hooks/useCopy'
import { useObjectUrls } from '../hooks/useObjectUrls'
import type { MessageActions } from '../messageActions'
import { rowPropsEqual } from '../messageUtils'
import { autoGrow, moveCaretToEnd } from '../textarea'
import { ActionButton } from './ActionButton'

export interface UserMessageProps {
  message: Message
  /** false while a reply is streaming */
  canEdit: boolean
  canRemember: boolean
  /** added during this visit (animates in) */
  fresh: boolean
  actions: MessageActions
}

const LONG_CHARS = 700
const LONG_LINES = 12

function EditBox({ initial, allowEmpty, onCancel, onSave }: { initial: string; allowEmpty: boolean; onCancel(): void; onSave(text: string): void }) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => autoGrow(ref.current, 320), [value])
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
    moveCaretToEnd(ref.current)
  }, [])

  const canSave = allowEmpty || !!value.trim()

  return (
    <div className="w-full rounded-[22px] bg-surface p-3">
      <textarea
        ref={ref}
        rows={1}
        value={value}
        aria-label="Edit message"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        className="w-full resize-none bg-transparent px-1 text-[16px] leading-6 text-text outline-none"
      />
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-11 rounded-full bg-bg px-4 text-[15px] font-medium text-text transition active:scale-[0.97] dark:bg-surface-2"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={() => onSave(value.trim())}
          className="h-11 rounded-full bg-text px-4 text-[15px] font-medium text-bg transition active:scale-[0.97] disabled:bg-surface-2 disabled:text-muted"
        >
          Send
        </button>
      </div>
    </div>
  )
}

export const UserMessage = memo(function UserMessage({ message, canEdit, canRemember, fresh, actions }: UserMessageProps) {
  const [editing, setEditing] = useState(false)
  const [showActions, setShowActions] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [copied, copy] = useCopy()
  const attachments = message.attachments ?? []
  const images = attachments.filter((a) => a.kind === 'image')
  const files = attachments.filter((a) => a.kind !== 'image')
  const urls = useObjectUrls(images)
  const content = message.content
  const long = content.length > LONG_CHARS || content.split('\n').length > LONG_LINES

  const toggleActions = () => {
    if (window.getSelection()?.toString()) return
    setShowActions((v) => !v)
  }

  const remember = () => {
    setSaving(true)
    void actions.remember(message).finally(() => setSaving(false))
  }

  return (
    <div data-message-id={message.id} className={cn('group flex flex-col items-end gap-1.5', fresh && 'animate-fade-up')}>
      {images.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {images.map((img) => (
            <button
              key={img.id}
              type="button"
              aria-label={`View ${img.name}`}
              onClick={() => actions.openImage({ blob: img.blob, mimeType: img.mimeType, name: img.name })}
              className="size-24 overflow-hidden rounded-2xl bg-surface transition active:scale-[0.98]"
            >
              {urls[img.id] && <img src={urls[img.id]} alt="" draggable={false} className="size-full object-cover" />}
            </button>
          ))}
        </div>
      )}
      {files.map((file) => (
        <div key={file.id} className="flex max-w-[85%] items-center gap-2.5 rounded-2xl bg-surface px-3 py-2.5">
          <FileText className="size-5 shrink-0 text-muted" aria-hidden />
          <span className="min-w-0 truncate text-[15px]">{file.name}</span>
          <span className="shrink-0 text-[13px] text-muted">{formatBytes(file.size)}</span>
        </div>
      ))}

      {editing ? (
        <EditBox
          initial={content}
          allowEmpty={attachments.length > 0}
          onCancel={() => setEditing(false)}
          onSave={(text) => {
            setEditing(false)
            setShowActions(false)
            actions.editAndResend(message.id, text)
          }}
        />
      ) : (
        content && (
          <div
            onClick={toggleActions}
            className="max-w-[85%] rounded-[22px] bg-surface px-4 py-2.5 text-[16px] leading-[1.6] break-words whitespace-pre-wrap"
          >
            <div className={cn(long && !expanded && 'line-clamp-12')}>{content}</div>
            {long && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setExpanded((v) => !v)
                }}
                className="-mb-1 flex h-9 items-center text-sm font-medium text-muted hover:text-text"
              >
                {expanded ? 'Show less' : 'Show more'}
              </button>
            )}
          </div>
        )
      )}

      {!editing && (
        <div
          className={cn(
            '-mr-2.5 -mt-1 items-center transition-opacity duration-150',
            showActions || !content
              ? 'flex opacity-100'
              : 'hidden opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:hover)]:flex',
          )}
        >
          {content && (
            <ActionButton
              label={copied ? 'Copied' : 'Copy'}
              icon={copied ? <Check className="size-[18px] text-text" /> : <Copy className="size-[18px]" />}
              onClick={() => copy(content)}
            />
          )}
          {canRemember && content && (
            <ActionButton
              label="Remember this"
              disabled={saving}
              icon={saving ? <Spinner className="size-4" /> : <BookmarkPlus className="size-[18px]" />}
              onClick={remember}
            />
          )}
          <ActionButton label="Edit" disabled={!canEdit} icon={<Pencil className="size-[18px]" />} onClick={() => setEditing(true)} />
        </div>
      )}
    </div>
  )
}, rowPropsEqual)
