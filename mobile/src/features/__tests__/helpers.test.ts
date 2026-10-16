import type { Memory, Message } from '@shared/protocol'
import { MODELS } from '@/api/mock/data'
import { fitWithin } from '@/features/chat/attachments'
import { mergeMessages, type LiveEntry } from '@/features/chat/runtime'
import { isYouTube } from '@/features/library/links'
import { sortMemories } from '@/features/memory/kinds'
import { filterModels, formatContext, toggleSelection } from '@/features/models/filter'
import { shortModelName } from '@/features/models/picker-bridge'
import { newTurn } from '@/api/reducer'

jest.mock('expo-image-picker', () => ({}))
jest.mock('expo-document-picker', () => ({}))
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: {} }))

const msg = (id: string, role: Message['role'], text = id): Message => ({ id, conversationId: 'c', role, text, status: 'complete', createdAt: 0 })

describe('mergeMessages (live turn over the cached chat)', () => {
  const persisted = [msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('a2', 'assistant')]
  const entry = (patch: Partial<LiveEntry>): LiveEntry => ({
    key: 'c',
    turn: { ...newTurn('c', 'a3'), message: { ...msg('a3', 'assistant', 'streaming…'), status: 'streaming' } },
    userMessage: msg('u3', 'user', 'new question'),
    request: { text: 'new question' },
    files: [],
    phase: 'streaming',
    ...patch,
  })

  it('appends the optimistic user message and the streaming answer', () => {
    expect(mergeMessages(persisted, entry({})).map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
  })

  it('hides the replaced branch on edit and regenerate until the refetch arrives', () => {
    expect(mergeMessages(persisted, entry({ request: { text: 'x', editMessageId: 'u2' } })).map((m) => m.id)).toEqual(['u1', 'a1', 'u3', 'a3'])
    expect(mergeMessages(persisted, entry({ userMessage: undefined, request: { text: 'x', regenerateMessageId: 'a2' } })).map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a3'])
  })

  it('does not duplicate once the Brain has the turn', () => {
    const after = [...persisted, msg('u3', 'user'), msg('a3', 'assistant', 'final')]
    const done = entry({ phase: 'done', turn: { ...newTurn('c', 'a3'), finished: true, message: msg('a3', 'assistant', 'final') } })
    expect(mergeMessages(after, done).map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
  })

  it('shows only the user bubble while queued offline', () => {
    expect(mergeMessages(persisted, entry({ phase: 'queued' })).map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3'])
  })
})

describe('small helpers', () => {
  it('fits images within 1600px without upscaling', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
  })

  it('filters and sorts the model catalog', () => {
    expect(filterModels(MODELS, 'claude', 'all').every((m) => m.provider === 'Anthropic')).toBe(true)
    expect(filterModels(MODELS, '', 'image').every((m) => m.outputModalities.includes('image'))).toBe(true)
    expect(filterModels(MODELS, '', 'cheap').every((m) => m.pricing.input < 1)).toBe(true)
    expect(formatContext(1_000_000)).toBe('1M')
    expect(formatContext(128_000)).toBe('128K')
    expect(toggleSelection(['a', 'b'], 'c', 2)).toEqual(['a', 'b'])
    expect(toggleSelection(['a', 'b'], 'a', 2)).toEqual(['b'])
  })

  it('names models before the catalog loads', () => {
    expect(shortModelName('anthropic/claude-sonnet-4.6')).toBe('Claude Sonnet 4.6')
    expect(shortModelName('auto')).toBe('Auto')
    expect(shortModelName('x/y', new Map([['x/y', 'Nice Name']]))).toBe('Nice Name')
  })

  it('sorts memories pinned first, then by kind', () => {
    const m = (id: string, kind: Memory['kind'], pinned = false, updatedAt = 0): Memory => ({ id, text: id, kind, pinned, createdAt: 0, updatedAt })
    const sorted = sortMemories([m('goal', 'goal'), m('fact-old', 'fact', false, 1), m('pinned-pref', 'preference', true), m('fact-new', 'fact', false, 2)], 'all', '')
    expect(sorted.map((x) => x.id)).toEqual(['pinned-pref', 'fact-new', 'fact-old', 'goal'])
    expect(sortMemories(sorted, 'fact', 'new').map((x) => x.id)).toEqual(['fact-new'])
  })

  it('recognises YouTube links', () => {
    expect(isYouTube('https://youtu.be/abc')).toBe(true)
    expect(isYouTube('https://www.youtube.com/watch?v=1')).toBe(true)
    expect(isYouTube('https://example.com')).toBe(false)
  })
})
