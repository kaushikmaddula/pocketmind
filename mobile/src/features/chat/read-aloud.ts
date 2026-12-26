import * as Speech from 'expo-speech'
import { AppState } from 'react-native'
import { create } from 'zustand'
import { toast } from '@/components/toast'
import { plainText } from '@/native/snapshot'

/** One voice at a time. A late completion must never stop a newer utterance. */
export const useReading = create<{ id?: string }>(() => ({}))
let generation = 0
let listener: ReturnType<typeof AppState.addEventListener> | undefined

function finish() {
  listener?.remove()
  listener = undefined
  useReading.setState({ id: undefined })
}

export async function stopReading() {
  generation++
  finish()
  await Speech.stop().catch(() => {})
}

export async function readAloud(id: string, markdown: string) {
  const text = plainText(markdown, Math.min(24000, Speech.maxSpeechInputLength))
  if (!text) return toast('No spoken text in this reply.')
  const current = ++generation
  finish()
  await Speech.stop().catch(() => {})
  if (current !== generation || AppState.currentState !== 'active') return
  useReading.setState({ id })
  listener = AppState.addEventListener('change', (s) => { if (s !== 'active') void stopReading() })
  const done = () => { if (current === generation) finish() }
  const failed = () => {
    if (current !== generation) return
    finish()
    toast('Could not read this answer aloud.', 'error')
  }
  try {
    Speech.speak(text, { onDone: done, onStopped: done, onError: failed })
  } catch {
    failed()
  }
}
