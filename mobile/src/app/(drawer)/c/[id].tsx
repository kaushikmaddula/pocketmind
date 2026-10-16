import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { ChatScreen } from '@/features/chat/chat-screen'

/**
 * /c/new, /c/local-…, /c/<conversationId>. When a new chat gets its id the param is swapped in place,
 * so the screen (and its scroll position, keyboard, composer) stays mounted.
 */
export default function ChatRoute() {
  const { id = 'new', assistantId, projectId } = useLocalSearchParams<{ id: string; assistantId?: string; projectId?: string }>()
  const [session, setSession] = useState<{ key: string; ids: string[] }>({ key: id, ids: [id] })
  if (!session.ids.includes(id)) {
    // a different chat was opened: start a new screen instance (React's "adjust state while rendering")
    setSession({ key: id, ids: [id] })
  }
  const onKeyChange = useCallback((next: string) => {
    setSession((s) => (s.ids.includes(next) ? s : { ...s, ids: [...s.ids, next] }))
    router.setParams({ id: next })
  }, [])
  // 'new' → local → real are one session (same key); opening another chat remounts
  return <ChatScreen key={session.key} id={id} assistantId={assistantId} projectId={projectId} onKeyChange={onKeyChange} />
}
