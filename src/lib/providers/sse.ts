export interface SSEEvent {
  /** `event:` field, 'message' when absent */
  event: string
  data: string
  id?: string
}

/**
 * Incremental Server-Sent Events parser (WHATWG event-stream rules): accepts chunks split anywhere,
 * LF / CRLF / CR line endings, multi-line `data:`, `event:` / `id:` fields, and `:` comment keepalives.
 */
export class SSEParser {
  private buffer = ''
  private data: string[] = []
  private eventType = ''
  private lastId: string | undefined
  private readonly onEvent: (event: SSEEvent) => void

  constructor(onEvent: (event: SSEEvent) => void) {
    this.onEvent = onEvent
  }

  feed(chunk: string): void {
    const buf = this.buffer + chunk
    let start = 0
    for (let i = 0; i < buf.length; i++) {
      const ch = buf[i]
      if (ch !== '\n' && ch !== '\r') continue
      // A trailing CR may be the first half of a CRLF split across chunks.
      if (ch === '\r' && i === buf.length - 1) break
      this.line(buf.slice(start, i))
      if (ch === '\r' && buf[i + 1] === '\n') i++
      start = i + 1
    }
    this.buffer = buf.slice(start)
  }

  /** Call at end of stream: processes an unterminated last line and dispatches any pending event. */
  flush(): void {
    if (this.buffer) {
      const rest = this.buffer.replace(/\r$/, '')
      this.buffer = ''
      if (rest) this.line(rest)
    }
    this.dispatch()
  }

  private line(line: string): void {
    if (line === '') {
      this.dispatch()
      return
    }
    if (line.startsWith(':')) return
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') this.data.push(value)
    else if (field === 'event') this.eventType = value
    else if (field === 'id' && !value.includes('\0')) this.lastId = value
  }

  private dispatch(): void {
    const data = this.data.join('\n')
    const hasData = this.data.length > 0
    this.data = []
    const event = this.eventType || 'message'
    this.eventType = ''
    if (!hasData || data === '') return
    this.onEvent(this.lastId === undefined ? { event, data } : { event, data, id: this.lastId })
  }
}

/**
 * Yields SSE events from a fetch body. Cancels the underlying stream if the consumer stops early.
 * `onChunk` runs for every received chunk, keepalive comments included.
 */
export async function* readSSE(body: ReadableStream<Uint8Array>, onChunk?: () => void): AsyncGenerator<SSEEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const queue: SSEEvent[] = []
  const parser = new SSEParser((e) => queue.push(e))
  let finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      onChunk?.()
      parser.feed(decoder.decode(value, { stream: true }))
      while (queue.length) yield queue.shift()!
    }
    parser.feed(decoder.decode())
    parser.flush()
    while (queue.length) yield queue.shift()!
    finished = true
  } finally {
    if (!finished) reader.cancel().catch(() => {})
    else reader.releaseLock()
  }
}
