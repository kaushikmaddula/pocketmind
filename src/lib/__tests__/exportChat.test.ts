// @vitest-environment node
// Node's Blob survives fake-indexeddb's structuredClone; jsdom's does not.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import { conversationToMarkdown, formatTranscript, shareConversation, transcriptFileName } from '../exportChat'
import type { Conversation, Message, ModelInfo } from '../types'

const createdAt = new Date(2026, 2, 4, 9, 30).getTime()
const dateLine = `_${new Date(createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}_`

const conversation: Conversation = {
  id: 'c1',
  title: 'Trip to Goa',
  modelKey: 'openai:gpt-5',
  memoryEnabled: true,
  createdAt,
  updatedAt: createdAt,
}

const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })

const messages: Message[] = [
  {
    id: 'm1',
    conversationId: 'c1',
    role: 'user',
    content: 'Plan a weekend in Goa',
    attachments: [{ id: 'a1', kind: 'image', name: 'beach.jpg', mimeType: 'image/jpeg', size: 3, blob }],
    status: 'done',
    createdAt: createdAt + 1,
  },
  {
    id: 'm2',
    conversationId: 'c1',
    role: 'assistant',
    content: 'Day 1: **Baga beach**.',
    reasoning: 'SECRET CHAIN OF THOUGHT',
    modelKey: 'openai:gpt-5',
    citations: [
      { url: 'https://example.com/goa', title: 'Goa [guide]' },
      { url: 'https://example.com/a b(c)' },
      { url: 'javascript:alert(1)', title: 'bad' },
    ],
    status: 'done',
    createdAt: createdAt + 2,
  },
  {
    id: 'm3',
    conversationId: 'c1',
    role: 'assistant',
    content: '',
    images: [{ id: 'i1', mimeType: 'image/png', blob }],
    modelKey: 'openrouter:google/gemini-image',
    status: 'done',
    createdAt: createdAt + 3,
  },
  { id: 'm4', conversationId: 'c1', role: 'assistant', content: '', modelKey: 'openai:gpt-5', status: 'error', error: 'nope', createdAt: createdAt + 4 },
]

const model: ModelInfo = {
  key: 'openai:gpt-5',
  provider: 'openai',
  id: 'gpt-5',
  name: 'GPT-5',
  inputModalities: ['text'],
  outputModalities: ['text'],
  supportsReasoning: true,
  supportsTools: true,
  kind: 'chat',
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await db.conversations.put(conversation)
  // stored out of order: the transcript follows createdAt
  await db.messages.bulkPut([...messages].reverse())
  await db.models.put(model)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('conversationToMarkdown', () => {
  it('writes title, date and speaker blocks', async () => {
    const md = await conversationToMarkdown('c1')
    expect(md).toBe(
      [
        '# Trip to Goa',
        dateLine,
        '**You:**',
        'Plan a weekend in Goa',
        '[attachment: beach.jpg]',
        '**GPT-5:**',
        'Day 1: **Baga beach**.',
        'Sources:\n1. [Goa \\[guide\\]](https://example.com/goa)\n2. [https://example.com/a b(c)](https://example.com/a%20b%28c%29)',
        '**google/gemini-image:**',
        '[image]',
      ].join('\n\n') + '\n',
    )
  })

  it('omits reasoning and empty failed replies', async () => {
    const md = await conversationToMarkdown('c1')
    expect(md).not.toContain('SECRET')
    expect(md).not.toContain('javascript:')
    expect(md.match(/\*\*GPT-5:\*\*/g)).toHaveLength(1)
  })

  it('rejects unknown chats', async () => {
    await expect(conversationToMarkdown('missing')).rejects.toThrow()
  })

  it('falls back to a generic title and speaker', () => {
    const md = formatTranscript({ title: '  ', createdAt }, [{ ...messages[1]!, modelKey: undefined, citations: undefined }])
    expect(md.startsWith('# Chat\n')).toBe(true)
    expect(md).toContain('**Assistant:**')
  })
})

describe('transcriptFileName', () => {
  it('keeps readable names and strips unsafe characters', () => {
    expect(transcriptFileName('Trip to Goa')).toBe('Trip to Goa.md')
    expect(transcriptFileName('a/b:c?')).toBe('a b c.md')
    expect(transcriptFileName('   ')).toBe('Chat.md')
    expect(transcriptFileName('x'.repeat(100))).toBe(`${'x'.repeat(60)}.md`)
  })
})

describe('shareConversation', () => {
  function stubNavigator(nav: Partial<Navigator>) {
    vi.stubGlobal('navigator', nav)
  }

  it('shares a .md file when files are shareable', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    stubNavigator({ canShare: () => true, share })
    expect(await shareConversation('c1')).toBe(true)
    const { files } = share.mock.calls[0]![0] as ShareData
    expect(files![0]!.name).toBe('Trip to Goa.md')
    expect(files![0]!.type).toBe('text/markdown')
    expect(await files![0]!.text()).toContain('# Trip to Goa')
  })

  it('falls back to sharing text', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    stubNavigator({ canShare: () => false, share })
    expect(await shareConversation('c1')).toBe(true)
    const data = share.mock.calls[0]![0] as ShareData
    expect(data.title).toBe('Trip to Goa')
    expect(data.text).toContain('**You:**')
    expect(data.files).toBeUndefined()
  })

  it('returns false when the user cancels', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError'))
    stubNavigator({ canShare: () => true, share })
    expect(await shareConversation('c1')).toBe(false)
  })

  it('downloads when sharing is unavailable or fails', async () => {
    const click = vi.fn()
    const anchor = { click, remove: vi.fn(), href: '', download: '', rel: '' }
    vi.stubGlobal('document', { createElement: () => anchor, body: { append: vi.fn() } })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    stubNavigator({})
    expect(await shareConversation('c1')).toBe(true)
    expect(click).toHaveBeenCalledTimes(1)
    expect(anchor.download).toBe('Trip to Goa.md')

    stubNavigator({ canShare: () => true, share: vi.fn().mockRejectedValue(new DOMException('no gesture', 'NotAllowedError')) })
    expect(await shareConversation('c1')).toBe(true)
    expect(click).toHaveBeenCalledTimes(2)
  })
})
