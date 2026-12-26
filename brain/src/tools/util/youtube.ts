/** Parse public YouTube links locally. All remote page text comes from Exa. */
import { timestamp } from './text'

export function youTubeId(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return /^[\w-]{11}$/.test(raw.trim()) ? raw.trim() : undefined
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '')
  let id: string | null | undefined
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0]
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v')
    if (!id) {
      const m = /^\/(?:shorts|embed|live|v|e)\/([\w-]{11})/.exec(url.pathname)
      id = m?.[1]
    }
  }
  return id && /^[\w-]{11}$/.test(id) ? id : undefined
}

export interface TranscriptLine {
  startSec: number
  text: string
}

interface CaptionTrack {
  baseUrl: string
  languageCode: string
  kind?: string
  name?: { runs?: { text: string }[]; simpleText?: string }
}

/** Picks English manual captions, then English auto, then any manual, then anything. */
export function pickTrack(tracks: CaptionTrack[], prefer = 'en'): CaptionTrack | undefined {
  const lang = (t: CaptionTrack) => t.languageCode.toLowerCase().split('-')[0]
  return (
    tracks.find((t) => lang(t) === prefer && t.kind !== 'asr') ??
    tracks.find((t) => lang(t) === prefer) ??
    tracks.find((t) => t.kind !== 'asr') ??
    tracks[0]
  )
}

/** json3 caption payload → lines */
export function parseJson3(json: { events?: { tStartMs?: number; segs?: { utf8?: string }[] }[] }): TranscriptLine[] {
  const lines: TranscriptLine[] = []
  for (const ev of json.events ?? []) {
    if (!ev.segs) continue
    const text = ev.segs
      .map((s) => s.utf8 ?? '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) lines.push({ startSec: (ev.tStartMs ?? 0) / 1000, text: decodeEntities(text) })
  }
  return lines
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
}

export function formatTranscript(lines: TranscriptLine[], windowSec = 30): { text: string; blocks: TranscriptLine[] } {
  const blocks: TranscriptLine[] = []
  let cur: TranscriptLine | undefined
  for (const l of lines) {
    if (!cur || l.startSec - cur.startSec >= windowSec) {
      cur = { startSec: l.startSec, text: l.text }
      blocks.push(cur)
    } else cur.text += ` ${l.text}`
  }
  return { text: blocks.map((b) => `[${timestamp(b.startSec)}] ${b.text}`).join('\n\n'), blocks }
}
