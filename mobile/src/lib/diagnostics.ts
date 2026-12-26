import { nativeBuildVersion } from 'expo-application'
import { useConnection } from '@/state/connection'
import { kv } from './kv'

type Event = 'chart_open' | 'chart_invalid' | 'chart_render_failed' | 'voice_started' | 'voice_finished' |
  'voice_denied' | 'voice_unavailable' | 'voice_interrupted' | 'voice_failed' | 'chat_retry' | 'chat_resume' |
  'chat_disconnect' | 'chat_rejected' | 'chat_queued' | 'chat_send' | 'chat_finish' | 'chat_failed' | 'screen_error'
type Day = Partial<Record<Event, number>>
type Counts = Record<string, Day>
const key = 'pm.diagnostic-counts-v1'

/** Keep local day totals even when the network breaks. Never retain an exception, URL, question, transcript or identity. */
export function dailyCounts(now = Date.now()) {
  const threshold = new Date(now - 31 * 86_400_000).toISOString().slice(0, 10)
  return Object.fromEntries(Object.entries(kv.get<Counts>(key, {})).filter(([day]) => day >= threshold))
}
export function logDiagnostic(event: Event) {
  try {
    const { client, me } = useConnection.getState()
    if (!client || client.isMock) return
    const today = new Date().toISOString().slice(0, 10)
    const counts = dailyCounts()
    const row = counts[today] ?? {}
    counts[today] = { ...row, [event]: (row[event] ?? 0) + 1 }
    kv.set(key, counts)
    if (!me?.features.includes('diagnostic_log')) return
    void client.transport.request('POST', '/diagnostics/log', {
      body: { event, build: nativeBuildVersion },
    }).catch(() => {})
  } catch {
    // A storage failure must not affect speech, rendering, or delivery.
  }
}
