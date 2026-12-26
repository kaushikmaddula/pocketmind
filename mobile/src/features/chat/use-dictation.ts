import { useEffect, useRef, useState } from 'react'
import { Alert, AppState, Keyboard, Linking } from 'react-native'
import { toast } from '@/components/toast'
import { logDiagnostic } from '@/lib/diagnostics'
import { newId } from '@/lib/id'
import { native, type DictationEvent } from '@/native/bridge'
import { stopReading } from './read-aloud'

interface Session { id: string; original: string; remove(): void; latest: string }
export function appendSpeech(original: string, hypothesis: string) {
  const phrase = hypothesis.trim()
  return phrase ? original + (original && !/\s$/.test(original) ? ' ' : '') + phrase : original
}

export function useDictation(key: string, text: string, commit: (text: string) => void, visible = true) {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'listening' | 'finishing'>('idle')
  const [preview, setPreview] = useState('')
  const current = useRef<Session | undefined>(undefined)
  const supported = visible && !!native?.startDictation && !!native?.stopDictation

  // Keep partial hypotheses in memory. Only a finished draft goes through normal draft storage.
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      const active = current.current
      if (state === 'background' && active) native?.stopDictation(active.id, false)
    })
    return () => {
      listener.remove()
      const active = current.current
      if (!active) return
      active.remove()
      current.current = undefined
      native?.stopDictation(active.id, true)
      setPreview('')
      setPhase('idle')
    }
  }, [key, visible])

  const stop = (discard: boolean) => {
    const active = current.current
    if (!active) return
    if (discard) {
      active.remove()
      current.current = undefined
      setPreview('')
      setPhase('idle')
    } else setPhase('finishing')
    native?.stopDictation(active.id, discard)
  }
  const start = async () => {
    if (!native || !supported || current.current) return
    Keyboard.dismiss()
    const id = newId('speech-')
    const session: Session = { id, original: text, latest: '', remove: () => {} }
    current.current = session
    setPreview(text)
    setPhase('starting')
    const receive = (event: DictationEvent) => {
      if (event.id !== id || current.current !== session) return
      if (event.text) session.latest = event.text
      const draft = appendSpeech(session.original, session.latest)
      if (event.state === 'partial' || event.state === 'listening') {
        setPhase(old => old === 'finishing' ? old : 'listening')
        if (event.state === 'listening') logDiagnostic('voice_started')
        setPreview(draft)
        return
      }
      current.current = undefined
      session.remove()
      setPreview('')
      setPhase('idle')
      if (event.state === 'cancelled') return
      if (session.latest) commit(draft)
      if (event.state === 'done') {
        logDiagnostic('voice_finished')
        if (!session.latest) toast('I didn’t hear any speech. Try again.')
      } else if (event.state === 'denied') {
        logDiagnostic('voice_denied')
        Alert.alert('Allow dictation', 'Enable Microphone and Speech Recognition for PocketMind in Settings.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => void Linking.openSettings().catch(() => {}) },
        ])
      } else {
        logDiagnostic(event.state === 'unavailable' ? 'voice_unavailable' : event.state === 'interrupted' ? 'voice_interrupted' : 'voice_failed')
        toast(session.latest ? 'Dictation stopped. Check your draft.' : 'Dictation unavailable. Try the keyboard microphone.', 'error')
      }
    }
    try {
      await stopReading()
      if (current.current !== session) return
      const token = native.addListener('onDictation', receive)
      session.remove = () => token.remove()
      native.startDictation(id)
    } catch { receive({ id, state: 'failed', text: '' }) }
  }
  return { supported, phase, active: phase !== 'idle', preview, start, stop }
}
