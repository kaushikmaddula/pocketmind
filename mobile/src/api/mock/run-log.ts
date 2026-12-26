/**
 * A mock "server-side" run: events are produced on a timer whether or not anyone is listening, and kept
 * in a log, so a client that disconnects (app backgrounded) can resume with `?after=<seq>` exactly like
 * the real Brain's `/runs/:id/events`.
 */
import type { BrainEvent } from '@shared/protocol'
import type { StreamEvent } from '../transport'

export type ScriptStep = { wait: number } | { event: BrainEvent } | { call: () => BrainEvent | BrainEvent[] | void }

export class RunLog {
  readonly events: StreamEvent[] = []
  done = false
  stopped = false
  private listeners = new Set<() => void>()
  private seq = 0

  constructor(readonly id: string) {}

  push(event: BrainEvent): void {
    if (this.done) return
    this.events.push({ seq: ++this.seq, event })
    if (event.type === 'done' || event.type === 'error') this.done = true
    this.listeners.forEach((fn) => fn())
  }

  /** Runs a script; `speed` scales waits (0 in tests). `onEvent` lets the server mirror state. */
  async play(script: ScriptStep[], speed: number, onEvent: (event: BrainEvent) => void): Promise<void> {
    for (const step of script) {
      if (this.stopped || this.done) return
      if ('wait' in step) {
        if (speed > 0) await new Promise((r) => setTimeout(r, step.wait * speed))
        continue
      }
      const produced = 'event' in step ? step.event : step.call()
      const list = produced ? (Array.isArray(produced) ? produced : [produced]) : []
      for (const event of list) {
        if (this.stopped || this.done) return
        onEvent(event)
        this.push(event)
      }
    }
  }

  /** Replay everything after `after`, then follow live events until the run ends or `signal` aborts. */
  async *tail(after: number, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    let index = this.events.findIndex((e) => e.seq > after)
    if (index === -1) index = this.events.length
    while (true) {
      if (signal?.aborted) {
        const err = new Error('Aborted')
        err.name = 'AbortError'
        throw err
      }
      if (index < this.events.length) {
        yield this.events[index++]!
        continue
      }
      if (this.done) return
      await new Promise<void>((resolve) => {
        const wake = () => {
          this.listeners.delete(wake)
          signal?.removeEventListener('abort', wake)
          resolve()
        }
        this.listeners.add(wake)
        signal?.addEventListener('abort', wake)
      })
    }
  }
}
