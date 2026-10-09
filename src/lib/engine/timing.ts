/** Dev-only latency trace per reply: send → request start → first byte → first paint (console.debug). */
const ENABLED = import.meta.env.DEV && import.meta.env.MODE !== 'test'

interface Trace {
  model: string
  send: number
  request?: number
  firstByte?: number
  attempts: number
}

const traces = new Map<string, Trace>()
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export const timing = {
  /** `at` = when the user hit send (performance.now()) */
  send(replyId: string, model: string, at = now()): void {
    if (ENABLED) traces.set(replyId, { model, send: at, attempts: 0 })
  },
  request(replyId: string): void {
    const t = ENABLED ? traces.get(replyId) : undefined
    if (!t) return
    t.attempts++
    t.request ??= now()
  },
  firstByte(replyId: string): void {
    const t = ENABLED ? traces.get(replyId) : undefined
    if (t && t.firstByte === undefined) t.firstByte = now()
  },
  firstPaint(replyId: string): void {
    const t = ENABLED ? traces.get(replyId) : undefined
    if (!t || t.firstByte === undefined) return
    traces.delete(replyId)
    const paint = now()
    const ms = (a: number | undefined, b: number | undefined) => (a === undefined || b === undefined ? undefined : Math.round(b - a))
    console.debug(
      `[pocketmind] ${t.model}: send→request ${ms(t.send, t.request)}ms · request→first byte ${ms(t.request, t.firstByte)}ms · first byte→paint ${ms(t.firstByte, paint)}ms · total ${ms(t.send, paint)}ms${t.attempts > 1 ? ` (${t.attempts} attempts)` : ''}`,
    )
  },
  /** reply ended before anything painted */
  end(replyId: string): void {
    traces.delete(replyId)
  },
}
