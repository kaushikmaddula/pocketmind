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
  actions: MessageActions
}

export const MessageList = memo(function MessageList({ messages, modelMap, busy, canRemember, actions }: MessageListProps) {
  const lastId = messages.at(-1)?.id
  return (
    <div className="flex flex-col gap-4 px-4 pt-3 pb-6">
      {messages.map((m) => {
        if (m.role === 'user') {
          return <UserMessage key={m.id} message={m} canEdit={!busy} canRemember={canRemember} actions={actions} />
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
            actions={actions}
          />
        )
      })}
    </div>
  )
})
