import { describe, expect, it } from 'vitest'
import { dateLine, timeLine, type Clock } from '@/lib/engine'
import type { Attachment, Message } from '@/lib/types'
import { buildContinuationMessages, buildRequestMessages, CONTINUE_PROMPT, DEFAULT_SYSTEM_PROMPT, OMITTED_ATTACHMENT_TEXT, WEB_SEARCH_POLICY } from '../requestBuilder'

const clock: Clock = { now: new Date('2026-10-09T14:37:00Z'), timeZone: 'Asia/Kolkata', locale: 'en-IN' }
const date = dateLine(clock)
const time = timeLine(clock)
const volatile = (extra?: string) => ({ role: 'system', content: extra ? `${time}\n\n${extra}` : time })

let seq = 0
function msg(partial: Partial<Message> & Pick<Message, 'role'>): Message {
  seq += 1
  return { id: `m${seq}`, conversationId: 'c1', content: '', status: 'done', createdAt: seq, ...partial }
}

const image: Attachment = { id: 'a1', kind: 'image', name: 'cat.jpg', mimeType: 'image/jpeg', size: 10, blob: new Blob(['x']) }
const pdf: Attachment = { id: 'a2', kind: 'file', name: 'doc.pdf', mimeType: 'application/pdf', size: 10, blob: new Blob(['x']) }

const textOnly = { inputModalities: ['text' as const] }
const vision = { inputModalities: ['text' as const, 'image' as const] }

describe('buildRequestMessages', () => {
  it('sends a stable system message (instructions + date) and a volatile one (time + memory)', () => {
    const out = buildRequestMessages({
      systemPrompt: '  Be brief.  ',
      memoryPrompt: 'User lives in Pune.',
      history: [msg({ role: 'user', content: 'Hi' })],
      model: textOnly,
      clock,
    })
    expect(out).toEqual([
      { role: 'system', content: `Be brief.\n\n${date}` },
      volatile('User lives in Pune.'),
      { role: 'user', content: 'Hi' },
    ])
  })

  it('uses the default system prompt when systemPrompt is undefined', () => {
    const out = buildRequestMessages({ history: [msg({ role: 'user', content: 'Hi' })], model: textOnly, clock })
    expect(out[0]).toEqual({ role: 'system', content: `${DEFAULT_SYSTEM_PROMPT}\n\n${date}` })
    expect(out[1]).toEqual(volatile())
  })

  it('uses the default system prompt when systemPrompt is blank', () => {
    const out = buildRequestMessages({ systemPrompt: '   ', memoryPrompt: null, history: [msg({ role: 'user', content: 'Hi' })], model: textOnly })
    expect(out[0]?.content).toContain('You are PocketMind')
  })

  it('carries the current date, local time, time zone and locale', () => {
    const [stable, changing] = buildRequestMessages({ history: [msg({ role: 'user', content: 'Hi' })], model: textOnly, clock }).map((m) => m.content)
    const system = `${stable}\n\n${changing}`
    expect(system).toContain('Friday, October 9, 2026')
    // 14:37 UTC = 20:07 in Kolkata, rounded down to the quarter hour
    expect(system).toContain('8:00 PM')
    expect(system).toContain('Asia/Kolkata')
    expect(system).toContain('UTC+05:30')
    expect(system).toContain('en-IN')
    // the time lives only in the second message
    expect(stable).not.toContain('8:00 PM')
  })

  it('keeps the first system message byte-identical while time, memories, summary and search change', () => {
    const history = [msg({ role: 'user', content: 'Hi' })]
    const later: Clock = { ...clock, now: new Date('2026-10-09T17:55:00Z') }
    const a = buildRequestMessages({ systemPrompt: 'Be brief.', history, model: textOnly, clock })
    const b = buildRequestMessages({ systemPrompt: 'Be brief.', memoryPrompt: 'New fact', summary: '- notes', webSearch: true, history, model: textOnly, clock: later })
    expect(b[0]).toEqual(a[0])
    expect(b[1]).not.toEqual(a[1])
  })

  it('a custom system prompt wins over the default but keeps the date context', () => {
    const out = buildRequestMessages({ systemPrompt: 'Be brief.', history: [msg({ role: 'user', content: 'Hi' })], model: textOnly, clock })
    expect(out[0]?.content).toBe(`Be brief.\n\n${date}`)
    expect(out[0]?.content).not.toContain('You are PocketMind')
  })

  it('skips errored, streaming and empty assistant messages but keeps stopped partials', () => {
    const out = buildRequestMessages({
      history: [
        msg({ role: 'user', content: 'Q1' }),
        msg({ role: 'assistant', content: 'partial', status: 'error' }),
        msg({ role: 'user', content: 'Q2' }),
        msg({ role: 'assistant', content: '   ', status: 'done' }),
        msg({ role: 'assistant', content: 'half an answer', status: 'stopped' }),
        msg({ role: 'user', content: 'Q3' }),
        msg({ role: 'assistant', content: '', status: 'streaming' }),
      ],
      model: textOnly,
    })
    expect(out.slice(0, 2).map((m) => m.role)).toEqual(['system', 'system'])
    expect(out.slice(2).map((m) => `${m.role}:${m.content}`)).toEqual(['user:Q1', 'user:Q2', 'assistant:half an answer', 'user:Q3'])
  })

  it('appends the web-search policy to the system message when search is on', () => {
    const out = buildRequestMessages({
      systemPrompt: 'Be brief.',
      memoryPrompt: null,
      webSearch: true,
      history: [msg({ role: 'user', content: 'Ok done' })],
      model: textOnly,
      clock,
    })
    expect(out[0]).toEqual({ role: 'system', content: `Be brief.\n\n${date}` })
    expect(out[1]).toEqual(volatile(WEB_SEARCH_POLICY))
    expect(out[1]?.content).toContain('DO NOT SEARCH')
    expect(out[1]?.content).toContain('Ok done')
  })

  it('omits the web-search policy when search is off', () => {
    const out = buildRequestMessages({
      systemPrompt: 'Be brief.',
      memoryPrompt: null,
      webSearch: false,
      history: [msg({ role: 'user', content: 'Hi' })],
      model: textOnly,
      clock,
    })
    expect(out).toEqual([{ role: 'system', content: `Be brief.\n\n${date}` }, volatile(), { role: 'user', content: 'Hi' }])
  })

  it('adds the summary of earlier turns after memory', () => {
    const out = buildRequestMessages({
      systemPrompt: 'Be brief.',
      memoryPrompt: 'User lives in Pune.',
      summary: '- Planning a Japan trip in April',
      history: [msg({ role: 'user', content: 'Hi' })],
      model: textOnly,
      clock,
    })
    const system = out[1]?.content ?? ''
    expect(out[0]?.content).not.toContain('Japan')
    expect(system.indexOf('User lives in Pune.')).toBeLessThan(system.indexOf('## Summary of earlier conversation'))
    expect(system).toContain('- Planning a Japan trip in April')
  })

  it('keeps attachments the model can read and drops the rest', () => {
    const history = [msg({ role: 'user', content: 'Look', attachments: [image, pdf] })]
    expect(buildRequestMessages({ history, model: vision })[2]).toEqual({ role: 'user', content: 'Look', attachments: [image] })
    expect(buildRequestMessages({ history, model: textOnly })[2]).toEqual({ role: 'user', content: 'Look' })
    expect(buildRequestMessages({ history, model: { inputModalities: ['text', 'image', 'file'] } })[2]?.attachments).toEqual([image, pdf])
  })

  it('re-sends images and PDFs only from the last two user turns', () => {
    const full = { inputModalities: ['text' as const, 'image' as const, 'file' as const] }
    const history = [
      msg({ role: 'user', content: 'First', attachments: [image, pdf] }),
      msg({ role: 'assistant', content: 'A1' }),
      msg({ role: 'user', content: '', attachments: [image] }),
      msg({ role: 'assistant', content: 'A2' }),
      msg({ role: 'user', content: 'Second', attachments: [image] }),
      msg({ role: 'assistant', content: 'A3' }),
      msg({ role: 'user', content: 'Third', attachments: [pdf] }),
    ]
    const out = buildRequestMessages({ history, model: full })
    expect(out[2]).toEqual({ role: 'user', content: 'First\n[Earlier image: cat.jpg]\n[Earlier PDF: doc.pdf]' })
    expect(out[4]).toEqual({ role: 'user', content: '[Earlier image: cat.jpg]' })
    expect(out[6]).toEqual({ role: 'user', content: 'Second', attachments: [image] })
    expect(out[8]).toEqual({ role: 'user', content: 'Third', attachments: [pdf] })
  })

  it('uses a placeholder when an attachment-only message loses all its attachments', () => {
    const out = buildRequestMessages({ history: [msg({ role: 'user', content: '', attachments: [image] })], model: textOnly })
    expect(out[0]?.content).toContain('You are PocketMind')
    expect(out[2]).toEqual({ role: 'user', content: OMITTED_ATTACHMENT_TEXT })
  })

  it('keeps the default system message when history drops empty user messages', () => {
    const out = buildRequestMessages({ history: [msg({ role: 'user', content: '  ' })], model: textOnly })
    expect(out.map((m) => m.role)).toEqual(['system', 'system'])
  })
})

describe('buildContinuationMessages', () => {
  it('sends the history, the partial reply and a final continue turn', () => {
    const out = buildContinuationMessages({
      systemPrompt: 'Be brief.',
      memoryPrompt: null,
      history: [msg({ role: 'user', content: 'Q1' }), msg({ role: 'assistant', content: 'A1' }), msg({ role: 'user', content: 'Write a poem' })],
      model: textOnly,
      partial: 'Roses are red,\nviolets',
      clock,
    })
    expect(out).toEqual([
      { role: 'system', content: `Be brief.\n\n${date}` },
      volatile(),
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: 'A1' },
      { role: 'user', content: 'Write a poem' },
      { role: 'assistant', content: 'Roses are red,\nviolets' },
      { role: 'user', content: CONTINUE_PROMPT },
    ])
    expect(CONTINUE_PROMPT).toBe('Continue exactly where you stopped. Do not repeat anything already written.')
  })

  it('keeps attachment filtering and skips a blank partial', () => {
    const out = buildContinuationMessages({
      history: [msg({ role: 'user', content: 'Look', attachments: [image, pdf] })],
      model: vision,
      partial: '   ',
      clock,
    })
    expect(out).toEqual([
      { role: 'system', content: `${DEFAULT_SYSTEM_PROMPT}\n\n${date}` },
      volatile(),
      { role: 'user', content: 'Look', attachments: [image] },
      { role: 'user', content: CONTINUE_PROMPT },
    ])
  })
})
