import { describe, expect, it } from 'vitest'
import { SSEParser, readSSE, type SSEEvent } from '../sse'
import { sseResponse } from './helpers'

function parse(chunks: string[], flush = true): SSEEvent[] {
  const events: SSEEvent[] = []
  const parser = new SSEParser((e) => events.push(e))
  for (const c of chunks) parser.feed(c)
  if (flush) parser.flush()
  return events
}

describe('SSEParser', () => {
  it('parses simple data events', () => {
    expect(parse(['data: {"a":1}\n\ndata: [DONE]\n\n'])).toEqual([
      { event: 'message', data: '{"a":1}' },
      { event: 'message', data: '[DONE]' },
    ])
  })

  it('handles chunks split mid-line and mid-field', () => {
    const events = parse(['da', 'ta: {"te', 'xt":"hi"}', '\n', '\nd', 'ata: x\n\n'])
    expect(events.map((e) => e.data)).toEqual(['{"text":"hi"}', 'x'])
  })

  it('handles CRLF, including CR and LF split across chunks', () => {
    const events = parse(['data: one\r', '\n\r', '\ndata: two\r\n\r\n'])
    expect(events.map((e) => e.data)).toEqual(['one', 'two'])
  })

  it('handles bare CR line endings', () => {
    expect(parse(['data: a\r\rdata: b\r\r']).map((e) => e.data)).toEqual(['a', 'b'])
  })

  it('reads event and id fields and joins multi-line data', () => {
    const events = parse(['event: response.output_text.delta\nid: 7\ndata: line1\ndata: line2\n\n'])
    expect(events).toEqual([{ event: 'response.output_text.delta', data: 'line1\nline2', id: '7' }])
  })

  it('resets the event type after each dispatch', () => {
    const events = parse(['event: a\ndata: 1\n\ndata: 2\n\n'])
    expect(events.map((e) => e.event)).toEqual(['a', 'message'])
  })

  it('ignores comment keepalives and events without data', () => {
    const events = parse([': OPENROUTER PROCESSING\n\n', ':\n', 'event: ping\n\n', 'data: ok\n\n'])
    expect(events).toEqual([{ event: 'message', data: 'ok' }])
  })

  it('keeps data without the optional space and colons inside values', () => {
    expect(parse(['data:{"url":"https://x"}\n\n'])[0]?.data).toBe('{"url":"https://x"}')
  })

  it('flushes an unterminated final event', () => {
    expect(parse(['data: tail'], false)).toEqual([])
    expect(parse(['data: tail'])).toEqual([{ event: 'message', data: 'tail' }])
  })
})

describe('readSSE', () => {
  it('decodes a byte stream into events, including multibyte characters split across chunks', async () => {
    const encoder = new TextEncoder()
    const bytes = encoder.encode('data: héllo 👋\n\ndata: [DONE]\n\n')
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 9))
        c.enqueue(bytes.slice(9, 15))
        c.enqueue(bytes.slice(15))
        c.close()
      },
    })
    const out: string[] = []
    for await (const e of readSSE(body)) out.push(e.data)
    expect(out).toEqual(['héllo 👋', '[DONE]'])
  })

  it('stops cleanly when the consumer breaks early', async () => {
    const res = sseResponse(['data: 1\n\n', 'data: 2\n\n'])
    const out: string[] = []
    for await (const e of readSSE(res.body!)) {
      out.push(e.data)
      break
    }
    expect(out).toEqual(['1'])
  })
})
