/**
 * YouTube transcripts without an API key. The web watch page's caption URLs now need a proof-of-origin token, but
 * the Innertube `player` endpoint used by the mobile apps still returns caption tracks that download as json3.
 * Falls back to the public oEmbed endpoint for the title when no captions exist.
 */
import { BrainError } from '../../contracts'
import { BROWSER_UA } from './net'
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

export interface YouTubeTranscript {
  id: string
  title: string
  author?: string
  lengthSec?: number
  description?: string
  language?: string
  /** auto-generated captions */
  auto?: boolean
  lines: TranscriptLine[]
  /** why there is no transcript (no captions, bot check…) */
  unavailable?: string
}

interface CaptionTrack {
  baseUrl: string
  languageCode: string
  kind?: string
  name?: { runs?: { text: string }[]; simpleText?: string }
}

interface PlayerResponse {
  playabilityStatus?: { status?: string; reason?: string }
  videoDetails?: { title?: string; author?: string; lengthSeconds?: string; shortDescription?: string }
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } }
}

const CLIENTS = [
  { clientName: 'ANDROID', clientVersion: '20.10.38', androidSdkVersion: 30, userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip' },
  { clientName: 'IOS', clientVersion: '20.10.4', deviceModel: 'iPhone16,2', userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)' },
  { clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', clientVersion: '2.0', userAgent: 'Mozilla/5.0 (PlayStation; PlayStation 4/12.00) AppleWebKit/605.1.15 (KHTML, like Gecko)' },
  { clientName: 'MWEB', clientVersion: '2.20250311.03.00', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1' },
]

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

export async function fetchTranscript(id: string, opts: { signal?: AbortSignal; fetchImpl?: typeof fetch; lang?: string } = {}): Promise<YouTubeTranscript> {
  const f = opts.fetchImpl ?? fetch
  const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000)
  let player: PlayerResponse | undefined
  let lastReason = ''
  for (const client of CLIENTS) {
    const { userAgent, ...ctxClient } = client
    try {
      const res = await f('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        // one slow client must not eat the whole budget
        signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        headers: { 'content-type': 'application/json', 'user-agent': userAgent, 'accept-language': 'en' },
        body: JSON.stringify({ context: { client: { ...ctxClient, hl: 'en', gl: 'IN' } }, videoId: id, contentCheckOk: true, racyCheckOk: true }),
      })
      if (!res.ok) {
        lastReason = `player ${res.status}`
        continue
      }
      const j = (await res.json()) as PlayerResponse
      const tracks = j.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
      if (j.videoDetails?.title) player = player ?? j
      if (tracks.length) {
        player = j
        break
      }
      lastReason = j.playabilityStatus?.reason ?? j.playabilityStatus?.status ?? 'no captions'
    } catch (e) {
      if (opts.signal?.aborted) throw new BrainError('cancelled', 'Cancelled', false, 499)
      lastReason = (e as Error).message
    }
  }

  const details = player?.videoDetails
  const base: Omit<YouTubeTranscript, 'lines'> = {
    id,
    title: details?.title ?? (await oembedTitle(id, f, signal)) ?? `YouTube video ${id}`,
    author: details?.author,
    lengthSec: details?.lengthSeconds ? Number(details.lengthSeconds) : await watchPageLength(id, f, signal),
    description: details?.shortDescription,
  }
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
  const track = pickTrack(tracks, opts.lang)
  if (!track) return { ...base, lines: [], unavailable: lastReason || 'no captions' }

  const url = new URL(track.baseUrl)
  url.searchParams.set('fmt', 'json3')
  const res = await f(url.toString(), { signal, headers: { 'user-agent': BROWSER_UA } })
  const body = res.ok ? await res.text() : ''
  const lines = body ? parseJson3(JSON.parse(body)) : []
  return { ...base, lines, language: track.languageCode, auto: track.kind === 'asr' }
}

/** Video length from the public watch page (used to decide whether the paid video-model fallback is affordable). */
async function watchPageLength(id: string, f: typeof fetch, signal: AbortSignal): Promise<number | undefined> {
  try {
    const res = await f(`https://www.youtube.com/watch?v=${id}&hl=en`, { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), headers: { 'user-agent': BROWSER_UA, 'accept-language': 'en' } })
    if (!res.ok) return undefined
    const m = /"lengthSeconds":"(\d+)"/.exec(await res.text())
    return m ? Number(m[1]) : undefined
  } catch {
    return undefined
  }
}

async function oembedTitle(id: string, f: typeof fetch, signal: AbortSignal): Promise<string | undefined> {
  try {
    const res = await f(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal })
    if (!res.ok) return undefined
    return ((await res.json()) as { title?: string }).title
  } catch {
    return undefined
  }
}

/** Groups caption lines into ~`windowSec` paragraphs, each prefixed with its timestamp: "[3:15] …". */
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
