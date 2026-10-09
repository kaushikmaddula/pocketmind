import { memo, type CSSProperties } from 'react'
import type { Message, ModelInfo } from '@/lib/types'
import type { MessageActions } from '../messageActions'
import { providerName, providerOfKey, shortModelName } from '../modelSelection'
import { AssistantMessage } from './AssistantMessage'
import { UserMessage } from './UserMessage'

interface MessageListProps {
  messages: Message[]
  modelMap: Map<string, ModelInfo>
  /** a reply is streaming in this chat */
  busy: boolean
  canRemember: boolean
  /** messages created after this (ms) are new this visit and animate in */
  freshAfter: number
  actions: MessageActions
}

/** The newest rows always render normally: they're where the reader is, and what the scroll controller anchors to. */
const ALWAYS_RENDERED = 4

/** Rough row height before it's first rendered (afterwards the browser remembers the real one). */
export function estimatedRowHeight(m: Message): number {
  const newlines = m.content.match(/\n/g)?.length ?? 0
  if (m.role === 'user') {
    const attachments = m.attachments ?? []
    const lines = Math.min(12, Math.max(1, Math.ceil(m.content.length / 34) + newlines))
    const images = attachments.some((a) => a.kind === 'image') ? 104 : 0
    return 44 + lines * 26 + images + attachments.filter((a) => a.kind !== 'image').length * 56
  }
  const lines = Math.ceil(m.content.length / 40) + Math.ceil(newlines / 2)
  return 48 + lines * 27 + (m.images?.length ? 320 : 0) + (m.citations?.length ? 48 : 0) + (m.reasoning ? 28 : 0)
}

/**
 * Off-screen finished rows skip layout and paint (`content-visibility: auto`), so long chats stay cheap to scroll
 * and update. The wrapper's side padding keeps the rows' slightly out-dented action buttons inside its paint clip.
 */
function rowStyle(m: Message, index: number, count: number): CSSProperties | undefined {
  if (index >= count - ALWAYS_RENDERED || m.status === 'streaming') return undefined
  return { contentVisibility: 'auto', containIntrinsicSize: `auto ${estimatedRowHeight(m)}px` }
}

export const MessageList = memo(function MessageList({ messages, modelMap, busy, canRemember, freshAfter, actions }: MessageListProps) {
  const lastId = messages.at(-1)?.id
  return (
    // pt-4 matches ANCHOR_GAP_PX (useChatScroll): the first message of a new chat is already in its anchored spot
    <div className="flex flex-col gap-5 px-4 pt-4 pb-2">
      {messages.map((m, i) => {
        const fresh = m.createdAt > freshAfter
        let row
        if (m.role === 'user') {
          row = <UserMessage message={m} canEdit={!busy} canRemember={canRemember} fresh={fresh} actions={actions} />
        } else {
          const model = m.modelKey ? modelMap.get(m.modelKey) : undefined
          row = (
            <AssistantMessage
              message={m}
              modelLabel={shortModelName(model, m.modelKey)}
              providerName={providerName(model?.provider ?? providerOfKey(m.modelKey))}
              canRegenerate={m.id === lastId && !busy}
              canRemember={canRemember}
              fresh={fresh}
              actions={actions}
            />
          )
        }
        return (
          <div key={m.id} className="-mx-3 flex min-w-0 flex-col px-3" style={rowStyle(m, i, messages.length)}>
            {row}
          </div>
        )
      })}
    </div>
  )
})
