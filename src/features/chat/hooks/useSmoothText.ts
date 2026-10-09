import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from './useMediaQuery'

/** While streaming, the reveal trails the received text by roughly this long (speed ∝ backlog). */
const LAG_S = 0.1
/** Hard limit: text that arrived this long ago is always on screen, however fast the stream. */
export const MAX_LAG_MS = 150
/** The first characters of a reply paint in the same frame they arrive (no warm-up buffer). */
export const FIRST_PAINT_CHARS = 48
const MIN_CPS = 30
/** Once the stream ends, whatever is left is revealed within this. */
export const FLUSH_S = 0.25
/** caps one frame's step (frames stop while the app is in the background) */
const MAX_DT_S = 0.1

/** Next revealed length (fractional) after `dt` seconds. `flushCps` = constant speed that finishes a stopped stream. */
export function revealStep(shown: number, total: number, dt: number, streaming: boolean, flushCps = 0): number {
  const backlog = total - shown
  if (backlog <= 0) return total
  const cps = streaming ? Math.max(MIN_CPS, backlog / LAG_S) : Math.max(MIN_CPS, flushCps, backlog / FLUSH_S)
  return Math.min(total, shown + cps * dt)
}

/** First `n` UTF-16 units of `text`, never splitting a surrogate pair. */
export function cutText(text: string, n: number): string {
  if (n >= text.length) return text
  let end = Math.max(0, Math.floor(n))
  const code = text.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end++
  return text.slice(0, end)
}

interface Arrival {
  /** text length after this chunk */
  len: number
  /** performance.now() when it arrived */
  at: number
}

interface RevealState {
  pos: number
  text: string
  streaming: boolean
  flushCps: number
  frame: number
  last: number
  arrivals: Arrival[]
}

/** Revealed length must reach every chunk that arrived MAX_LAG_MS or more before `now`. */
function lagFloor(arrivals: Arrival[], now: number): number {
  let floor = 0
  while (arrivals.length && arrivals[0]!.at <= now - MAX_LAG_MS) floor = arrivals.shift()!.len
  return floor
}

/**
 * Reveals streamed text at an even, adaptive pace instead of in network-sized bursts. Only text that arrives
 * while `streaming` is animated (text already there when it starts is shown at once). A reply's first characters
 * paint immediately, and the reveal never trails arrival by more than MAX_LAG_MS. `revealing` stays true
 * until the reveal has caught up after the stream ends.
 */
export function useSmoothText(text: string, streaming: boolean): { text: string; revealing: boolean } {
  const reduced = useReducedMotion()
  /** revealed length; null = not animating, show everything */
  const [shown, setShown] = useState<number | null>(() => (streaming ? text.length : null))
  /** this row started empty and streaming: a brand-new reply */
  const [fromEmpty] = useState(() => streaming && text.length === 0)
  const state = useRef<RevealState>({ pos: text.length, text, streaming, flushCps: 0, frame: 0, last: 0, arrivals: [] })
  const smoothing = shown !== null && !reduced
  const firstPaint = smoothing && fromEmpty && streaming ? Math.min(text.length, FIRST_PAINT_CHARS) : 0

  // A stream starting on a row that's already on screen (continue): reveal only what comes next.
  useEffect(() => {
    if (!streaming || shown !== null) return
    state.current.pos = text.length
    setShown(text.length)
  }, [streaming]) // only when a stream starts

  useEffect(() => {
    const s = state.current
    const now = performance.now()
    if (text.length > s.text.length && s.streaming) s.arrivals.push({ len: text.length, at: now })
    s.text = text
    if (s.streaming && !streaming) s.flushCps = Math.max(0, text.length - s.pos) / FLUSH_S
    s.streaming = streaming
    if (s.pos < firstPaint) s.pos = firstPaint
    if (!smoothing || s.frame) return
    if (streaming && s.pos >= text.length) {
      s.arrivals.length = 0
      return
    }
    s.last = now
    const tick = (t: number) => {
      const dt = Math.min(MAX_DT_S, Math.max(0, (t - s.last) / 1000))
      s.last = t
      s.pos = Math.max(revealStep(s.pos, s.text.length, dt, s.streaming, s.flushCps), lagFloor(s.arrivals, t))
      if (s.pos < s.text.length) {
        setShown(Math.floor(s.pos))
        s.frame = requestAnimationFrame(tick)
        return
      }
      s.frame = 0
      s.arrivals.length = 0
      setShown(s.streaming ? s.text.length : null)
    }
    s.frame = requestAnimationFrame(tick)
  }, [text, streaming, smoothing, firstPaint])

  useEffect(() => () => cancelAnimationFrame(state.current.frame), [])

  if (!smoothing) return { text, revealing: false }
  return { text: cutText(text, Math.max(shown, firstPaint)), revealing: true }
}
