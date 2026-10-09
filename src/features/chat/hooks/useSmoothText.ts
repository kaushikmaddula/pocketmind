import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from './useMediaQuery'

/** While streaming, the reveal trails the received text by roughly this long (speed ∝ backlog). */
const LAG_S = 0.18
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

interface RevealState {
  pos: number
  text: string
  streaming: boolean
  flushCps: number
  frame: number
  last: number
}

/**
 * Reveals streamed text at an even, adaptive pace instead of in network-sized bursts. Only text that arrives
 * while `streaming` is animated (text already there when it starts is shown at once). `revealing` stays true
 * until the reveal has caught up after the stream ends.
 */
export function useSmoothText(text: string, streaming: boolean): { text: string; revealing: boolean } {
  const reduced = useReducedMotion()
  /** revealed length; null = not animating, show everything */
  const [shown, setShown] = useState<number | null>(() => (streaming ? text.length : null))
  const state = useRef<RevealState>({ pos: text.length, text, streaming, flushCps: 0, frame: 0, last: 0 })
  const smoothing = shown !== null && !reduced

  // A stream starting on a row that's already on screen (continue): reveal only what comes next.
  useEffect(() => {
    if (!streaming || shown !== null) return
    state.current.pos = text.length
    setShown(text.length)
  }, [streaming]) // only when a stream starts

  useEffect(() => {
    const s = state.current
    s.text = text
    if (s.streaming && !streaming) s.flushCps = Math.max(0, text.length - s.pos) / FLUSH_S
    s.streaming = streaming
    if (!smoothing || s.frame) return
    if (streaming && s.pos >= text.length) return
    s.last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(MAX_DT_S, Math.max(0, (now - s.last) / 1000))
      s.last = now
      s.pos = revealStep(s.pos, s.text.length, dt, s.streaming, s.flushCps)
      if (s.pos < s.text.length) {
        setShown(Math.floor(s.pos))
        s.frame = requestAnimationFrame(tick)
        return
      }
      s.frame = 0
      setShown(s.streaming ? s.text.length : null)
    }
    s.frame = requestAnimationFrame(tick)
  }, [text, streaming, smoothing])

  useEffect(() => () => cancelAnimationFrame(state.current.frame), [])

  if (!smoothing) return { text, revealing: false }
  return { text: cutText(text, shown), revealing: true }
}
