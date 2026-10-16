import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useRef } from 'react'
import { ChatScreen } from '@/features/chat/chat-screen'

/**
 * /c/new, /c/local-…, /c/<conversationId>. When a new chat gets its id the param is swapped in place,
 * so the screen (and its scroll position, keyboard, composer) stays mounted.
 */
export default function ChatRoute() {
  const { id = 'new', assistantId, projectId } = useLocalSearchParams<{ id: string; assistantId?: string; projectId?: string }>()
  const session = useRef<{ key: string; ids: Set<string> }>({ key: id, ids: new Set([id]) })
  if (!session.current.ids.has(id)) {
    // a different chat was opened: new screen instance
    session.current = { key: id, ids: new Set([id]) }
  }
  const onKeyChange = useCallback((next: string) => {
    session.current.ids.add(next)
    router.setParams({ id: next })
  }, [])
  // 'new' → local → real are one session (same key); opening another chat remounts
  return <ChatScreen key={session.current.key} id={id} assistantId={assistantId} projectId={projectId} onKeyChange={onKeyChange} />
}
