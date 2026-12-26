import * as Speech from 'expo-speech'
import { AppState } from 'react-native'
import { create } from 'zustand'
import { toast } from '@/components/toast'
import { plainText } from '@/native/snapshot'

/** Manual playback, live replies and transcription all share one audio owner. */
export const useReading = create<{ id?: string }>(() => ({}))
let current: { clear(): void } | undefined
let stopping = Promise.resolve()

/** Invalidate the JS queue immediately, then wait for the native synthesizer. */
export function stopReading(): Promise<void> {
  const old = current
  if (!old) return stopping
  current = undefined
  old.clear()
  stopping = stopping.then(() => Speech.stop()).catch(() => {})
  return stopping
}

export function startPlayback() {
  const ready = stopReading()
  const queue: string[] = []
  let playing = false
  let final = false
  let id: string | undefined
  let serial = 0
  const listener = AppState.addEventListener('change', (state) => {
    if (state !== 'active' && current === owner) void stopReading()
  })
  const owner = {
    clear() {
      listener.remove()
      queue.length = 0
      useReading.setState({ id: undefined })
    },
  }
  current = owner

  function finish() {
    if (current !== owner) return
    current = undefined
    owner.clear()
  }

  // Enqueue only one native utterance at a time. Stop, manual play and late iOS
  // callbacks can then never advance a stale queue.
  function pump() {
    if (current !== owner || playing) return
    if (AppState.currentState !== 'active') return finish()
    const text = queue.shift()
    if (!text) {
      if (final) finish()
      else useReading.setState({ id: undefined })
      return
    }
    playing = true
    const utterance = ++serial
    const active = () => current === owner && playing && serial === utterance
    const failed = () => {
      if (!active()) return
      finish()
      toast('Could not read this answer aloud.', 'error')
    }
    useReading.setState({ id })
    try {
      Speech.speak(text, {
        onDone: () => {
          if (!active()) return
          playing = false
          pump()
        },
        onStopped: () => { if (active()) finish() },
        onError: failed,
      })
    } catch {
      failed()
    }
  }

  return {
    active: () => current === owner,
    cancel() { if (current === owner) void stopReading() },
    append(messageId: string, phrases: string[], done: boolean) {
      if (current !== owner || final) return
      id = messageId
      const max = Math.max(1, Math.min(Speech.maxSpeechInputLength || 24000, 24000))
      for (let phrase of phrases) {
        while (phrase.length > max) {
          const space = phrase.lastIndexOf(' ', max)
          const cut = space > 0 ? space : max
          queue.push(phrase.slice(0, cut))
          phrase = phrase.slice(cut).trimStart()
        }
        if (phrase) queue.push(phrase)
      }
      final = done
      if (queue.length || done) return ready.then(pump)
    },
  }
}

export async function readAloud(id: string, markdown: string) {
  const text = plainText(markdown, 24000)
  if (!text) return toast('No spoken text in this reply.')
  await startPlayback().append(id, [text], true)
}
