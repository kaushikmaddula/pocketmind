import { AppState } from 'react-native'
import { create } from 'zustand'
import { toast } from '@/components/toast'
import type { LiveEntry } from './runtime'
import { startPlayback, stopReading } from './read-aloud'
import { spokenSentences } from './spoken-sentences'

interface LiveVoice {
  enabled: boolean
  toggle(): void
}

// Deliberately session-only. No voice preference, audio or reply text is persisted.
export const useLiveVoice = create<LiveVoice>((set, get) => ({
  enabled: false,
  toggle() {
    const enabled = !get().enabled && AppState.currentState === 'active'
    if (!enabled) void stopReading()
    set({ enabled })
    toast(enabled ? 'Live voice on. Turn off Silent Mode to hear new replies.' : 'Live voice off')
  },
}))

export function muteLiveVoice() {
  void stopReading()
  if (useLiveVoice.getState().enabled) useLiveVoice.setState({ enabled: false })
}

/** Created only by this screen's explicit send, never by mounting a saved conversation. */
export function startLiveReply(isPrivate: boolean) {
  if (isPrivate || !useLiveVoice.getState().enabled || AppState.currentState !== 'active') {
    void stopReading()
    return
  }
  let playback = startPlayback()
  let requestId: string | undefined
  let sent: string[] = []
  let previous = ''
  let ended = false

  function update(entry: LiveEntry | undefined) {
    if (ended || !requestId || !entry || !playback.active()) return
    const { request, phase, turn: { message, finished } } = entry
    if (request.clientRequestId !== requestId || request.options?.incognito || !useLiveVoice.getState().enabled ||
        phase === 'queued' || phase === 'failed' || message.status === 'stopped' || message.status === 'error' ||
        AppState.currentState !== 'active') {
      playback.cancel()
      return
    }
    if (message.role !== 'assistant' || (!finished && message.text === previous)) return
    const final = finished && message.status === 'complete'
    const text = message.text
    // No need to parse every token. A boundary becomes stable with the next space.
    if (!final && text.startsWith(previous) && !/[\s。！？।]/.test(text.slice(previous.length))) {
      previous = text
      return
    }
    previous = text
    const sentences = spokenSentences(text, final)
    if (sent.some((s, i) => s !== sentences[i])) {
      // Verify can replace the streamed draft. Discard stale queued narration
      // rather than speaking two conflicting versions of the answer.
      playback.cancel()
      playback = startPlayback()
      sent = []
    }
    const fresh = sentences.slice(sent.length)
    sent = sentences
    if (fresh.length || final) void playback.append(message.id, fresh, final)
    if (final) ended = true
  }

  return {
    bind(entry: LiveEntry | undefined) {
      requestId = entry?.request.clientRequestId
      if (!requestId) return playback.cancel()
      update(entry)
    },
    update,
    cancel: () => playback.cancel(),
  }
}
