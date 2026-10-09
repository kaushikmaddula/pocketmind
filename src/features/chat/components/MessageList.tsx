import { memo } from 'react'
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

export const MessageList = memo(function MessageList({ messages, modelMap, busy, canRemember, freshAfter, actions }: MessageListProps) {
  const lastId = messages.at(-1)?.id
  return (
    // pt-4 matches ANCHOR_GAP_PX (useChatScroll): the first message of a new chat is already in its anchored spot
    <div className="flex flex-col gap-5 px-4 pt-4 pb-2">
      {messages.map((m) => {
        const fresh = m.createdAt > freshAfter
        if (m.role === 'user') {
          return <UserMessage key={m.id} message={m} canEdit={!busy} canRemember={canRemember} fresh={fresh} actions={actions} />
        }
        const model = m.modelKey ? modelMap.get(m.modelKey) : undefined
        return (
          <AssistantMessage
            key={m.id}
            message={m}
            modelLabel={shortModelName(model, m.modelKey)}
            providerName={providerName(model?.provider ?? providerOfKey(m.modelKey))}
            canRegenerate={m.id === lastId && !busy}
            canRemember={canRemember}
            fresh={fresh}
            actions={actions}
          />
        )
      })}
    </div>
  )
})
