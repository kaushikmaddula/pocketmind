import { describe, expect, it } from 'vitest'
import type { Attachment, Message } from '@/lib/types'
import { buildContinuationMessages, buildRequestMessages, CONTINUE_PROMPT, DEFAULT_SYSTEM_PROMPT, OMITTED_ATTACHMENT_TEXT, WEB_SEARCH_POLICY } from '../requestBuilder'

const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })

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
  it('joins system prompt and memory into one system message', () => {
    const out = buildRequestMessages({
      systemPrompt: '  Be brief.  ',
      memoryPrompt: 'User lives in Pune.',
      history: [msg({ role: 'user', content: 'Hi' })],
      model: textOnly,
    })
    expect(out).toEqual([
      { role: 'system', content: 'Be brief.\n\nUser lives in Pune.' },
      { role: 'user', content: 'Hi' },
    ])
  })

  it('uses the default system prompt when systemPrompt is undefined', () => {
    const out = buildRequestMessages({ history: [msg({ role: 'user', content: 'Hi' })], model: textOnly })
    expect(out[0]).toEqual({ role: 'system', content: DEFAULT_SYSTEM_PROMPT.replace('{date}', today) })
  })

  it('uses the default system prompt when systemPrompt is blank', () => {
    const out = buildRequestMessages({ systemPrompt: '   ', memoryPrompt: null, history: [msg({ role: 'user', content: 'Hi' })], model: textOnly })
    expect(out[0]?.content).toContain('You are PocketMind')
  })

  it('fills {date} with today in the default prompt', () => {
    const out = buildRequestMessages({ history: [msg({ role: 'user', content: 'Hi' })], model: textOnly })
    const system = out[0]?.content ?? ''
    expect(system).not.toContain('{date}')
    expect(system).toContain(today)
  })

  it('a custom system prompt wins over the default', () => {
    const out = buildRequestMessages({ systemPrompt: 'Be brief.', history: [msg({ role: 'user', content: 'Hi' })], model: textOnly })
    expect(out[0]?.content).toBe('Be brief.')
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
    expect(out[0]?.role).toBe('system')
    expect(out.slice(1).map((m) => `${m.role}:${m.content}`)).toEqual(['user:Q1', 'user:Q2', 'assistant:half an answer', 'user:Q3'])
  })

  it('appends the web-search policy to the system message when search is on', () => {
    const out = buildRequestMessages({
      systemPrompt: 'Be brief.',
      memoryPrompt: null,
      webSearch: true,
      history: [msg({ role: 'user', content: 'Ok done' })],
      model: textOnly,
    })
    expect(out[0]).toEqual({ role: 'system', content: `Be brief.\n\n${WEB_SEARCH_POLICY}` })
    expect(out[0]?.content).toContain('DO NOT SEARCH')
    expect(out[0]?.content).toContain('Ok done')
  })

  it('omits the web-search policy when search is off', () => {
    const out = buildRequestMessages({
      systemPrompt: 'Be brief.',
      memoryPrompt: null,
      webSearch: false,
      history: [msg({ role: 'user', content: 'Hi' })],
      model: textOnly,
    })
    expect(out).toEqual([{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }])
  })

  it('keeps attachments the model can read and drops the rest', () => {
    const history = [msg({ role: 'user', content: 'Look', attachments: [image, pdf] })]
    expect(buildRequestMessages({ history, model: vision })[1]).toEqual({ role: 'user', content: 'Look', attachments: [image] })
    expect(buildRequestMessages({ history, model: textOnly })[1]).toEqual({ role: 'user', content: 'Look' })
    expect(buildRequestMessages({ history, model: { inputModalities: ['text', 'image', 'file'] } })[1]?.attachments).toEqual([image, pdf])
  })

  it('uses a placeholder when an attachment-only message loses all its attachments', () => {
    const out = buildRequestMessages({ history: [msg({ role: 'user', content: '', attachments: [image] })], model: textOnly })
    expect(out[0]?.content).toContain('You are PocketMind')
    expect(out[1]).toEqual({ role: 'user', content: OMITTED_ATTACHMENT_TEXT })
  })

  it('keeps the default system message when history drops empty user messages', () => {
    const out = buildRequestMessages({ history: [msg({ role: 'user', content: '  ' })], model: textOnly })
    expect(out).toHaveLength(1)
    expect(out[0]?.role).toBe('system')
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
    })
    expect(out).toEqual([
      { role: 'system', content: 'Be brief.' },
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
    })
    expect(out).toEqual([
      { role: 'system', content: DEFAULT_SYSTEM_PROMPT.replace('{date}', today) },
      { role: 'user', content: 'Look', attachments: [image] },
      { role: 'user', content: CONTINUE_PROMPT },
    ])
  })
})
