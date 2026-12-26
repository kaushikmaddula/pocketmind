import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { ChatScreen } from '@/features/chat/chat-screen'
import { getSharedPayload, promptFromSharedPayload } from '@/native/share'
import { useLock } from '@/state/lock'

/** Only preserve the mounted composer through a new → local → server id transition. */
export default function ChatRoute() {
  const { id = 'new', assistantId, projectId, prompt, camera, research, shareId } = useLocalSearchParams<{
    id: string; assistantId?: string; projectId?: string; prompt?: string; camera?: string; research?: string; shareId?: string
  }>()
  const locked = useLock((s) => s.locked)
  const incoming = useMemo(() => {
    if (id !== 'new' || locked) return
    const share = typeof shareId === 'string' && /^s\d+-[a-f0-9]{6}$/.test(shareId) ? getSharedPayload(shareId) : null
    const text = share ? promptFromSharedPayload(share) : typeof prompt === 'string' ? prompt.slice(0, 16000) : ''
    if (!text && !share && camera !== '1' && research !== '1') return
    return { text, files: share?.files.slice(0, 8) ?? [], camera: camera === '1', research: research === '1' }
  }, [id, locked, shareId, prompt, camera, research])
  const context = id === 'new' ? JSON.stringify([projectId, assistantId, shareId, prompt, camera, research]) : ''
  const [session, setSession] = useState({ id, context, serial: 0, next: '' })
  if (session.id !== id || session.context !== context) {
    const adopted = session.next === id && id !== 'new'
    setSession({ id, context, serial: session.serial + (adopted ? 0 : 1), next: '' })
  }
  const onKeyChange = useCallback((next: string) => {
    setSession((s) => ({ ...s, next }))
    router.setParams({ id: next, prompt: undefined, shareId: undefined, camera: undefined, research: undefined })
  }, [])
  return <ChatScreen key={session.serial} id={id} assistantId={assistantId} projectId={projectId} initialDraft={incoming} onKeyChange={onKeyChange} />
}
