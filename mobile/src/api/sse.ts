/**
 * Incremental Server-Sent Events parser (WHATWG rules, the subset the Brain uses).
 * Network chunks can split anywhere — mid-line, mid-field, even between `\r` and `\n` — so input is
 * buffered until a full line arrives, and an event is dispatched on the blank line that ends it.
 */
export interface SseMessage {
  /** the `id:` field (the Brain's sequence number), if any */
  id?: string
  /** the `event:` field; the Brain always sends the default "message" */
  event?: string
  data: string
}

export interface SseParser {
  push(chunk: string): void
  /** call at end of stream: dispatches a final event that had no trailing blank line */
  flush(): void
}

export function createSseParser(onMessage: (message: SseMessage) => void): SseParser {
  let buffer = ''
  let data: string[] = []
  let id: string | undefined
  let event: string | undefined
  /** a chunk ended with `\r`; if the next starts with `\n` it belongs to the same line break */
  let pendingCr = false

  const dispatch = () => {
    if (data.length > 0) onMessage({ id, event, data: data.join('\n') })
    data = []
    event = undefined
    // per spec the last event id persists across events; the Brain sends one per event anyway
  }

  const line = (text: string) => {
    if (text === '') return dispatch()
    if (text.startsWith(':')) return // comment / keep-alive
    const colon = text.indexOf(':')
    const field = colon === -1 ? text : text.slice(0, colon)
    let value = colon === -1 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') data.push(value)
    else if (field === 'id') id = value.includes('\0') ? id : value
    else if (field === 'event') event = value
    // `retry` and unknown fields are ignored
  }

  return {
    push(chunk) {
      if (!chunk) return
      if (pendingCr && chunk.startsWith('\n')) chunk = chunk.slice(1)
      pendingCr = false
      buffer += chunk
      let start = 0
      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i]
        if (ch === '\n' || ch === '\r') {
          line(buffer.slice(start, i))
          if (ch === '\r') {
            if (i + 1 < buffer.length) {
              if (buffer[i + 1] === '\n') i++
            } else {
              pendingCr = true
            }
          }
          start = i + 1
        }
      }
      buffer = buffer.slice(start)
    },
    flush() {
      if (buffer) line(buffer)
      buffer = ''
      dispatch()
    },
  }
}
