import { createSseParser, type SseMessage } from '../sse'

function parse(chunks: string[]): SseMessage[] {
  const out: SseMessage[] = []
  const p = createSseParser((m) => out.push(m))
  chunks.forEach((c) => p.push(c))
  p.flush()
  return out
}

describe('SSE parser', () => {
  it('parses id + data events', () => {
    expect(parse(['id: 1\ndata: {"type":"ping"}\n\nid: 2\ndata: {"type":"text","delta":"hi"}\n\n'])).toEqual([
      { id: '1', event: undefined, data: '{"type":"ping"}' },
      { id: '2', event: undefined, data: '{"type":"text","delta":"hi"}' },
    ])
  })

  it('handles chunks split mid-line and mid-field', () => {
    const text = 'id: 7\ndata: {"type":"text","delta":"hello world"}\n\n'
    const chunks = text.split('')
    expect(parse(chunks)).toEqual([{ id: '7', event: undefined, data: '{"type":"text","delta":"hello world"}' }])
  })

  it('handles CRLF and a CR split across chunks', () => {
    expect(parse(['id: 1\r', '\ndata: a\r\n\r\n', 'data: b\r\r'])).toEqual([
      { id: '1', event: undefined, data: 'a' },
      { id: '1', event: undefined, data: 'b' },
    ])
  })

  it('joins multi-line data and ignores comments and unknown fields', () => {
    expect(parse([': keep-alive\n', 'event: message\nretry: 100\ndata: line1\ndata: line2\nfoo: bar\n\n'])).toEqual([
      { id: undefined, event: 'message', data: 'line1\nline2' },
    ])
  })

  it('dispatches a final event without a trailing blank line on flush', () => {
    expect(parse(['id: 3\ndata: last'])).toEqual([{ id: '3', event: undefined, data: 'last' }])
  })

  it('keeps a value with no space after the colon, and empty data lines', () => {
    expect(parse(['data:x\ndata\n\n'])).toEqual([{ id: undefined, event: undefined, data: 'x\n' }])
  })
})
