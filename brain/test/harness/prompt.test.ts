import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => {
  const real = await vi.importActual<typeof import('../../src/core/api')>('../../src/core/api')
  const fake = await import('./core-fake')
  return { ...real, ...fake.api }
})

import type { Memory } from '../../../shared/protocol'
import type { TurnInput } from '../../src/contracts'
import { harness } from '../../src/harness'
import { insertMemory } from '../../src/harness/memory/store'
import { planTurn } from '../../src/harness/plan'
import {
  buildSystemMessages,
  dateLine,
  localeBlock,
  memoryBlock,
  PERSONA_V2,
  profileBlock,
  stableSystemPrompt,
  styleBlock,
  timeLine,
  turnBlock,
  volatileSystemPrompt,
  type PromptInput,
} from '../../src/harness/prompt'
import { DEFAULT_ROUTING } from '../../src/core/settings'
import { putInterview, putProfile, putStyle } from '../../src/harness/state'
import { store } from './core-fake'
import { fakeEmbed, fakeRunContext, msg, NOW, systemText } from './fakes'

const settings = { timezone: 'Asia/Kolkata', locale: 'en-IN', currency: 'INR' }
const m = (text: string, kind: Memory['kind']): Memory => ({ id: text, text, kind, createdAt: 0, updatedAt: 0 })

describe('prompt pieces', () => {
  it('persona has no hard-coded personal facts or pronouns about the owner', () => {
    for (const word of ['Kaushik', 'Hyderabad', 'India', 'Wispr', ' he ', ' his ', ' him ', ' she ', ' her ']) expect(PERSONA_V2).not.toContain(word)
  })
  it('date line is in the owner zone; time is rounded to 15 minutes', () => {
    expect(dateLine(NOW, 'Asia/Kolkata')).toBe('Today is Friday, October 16, 2026 (Asia/Kolkata, UTC+05:30).')
    // 14:07Z = 19:37 IST → rounded down to 7:30 PM
    expect(timeLine(NOW, 'Asia/Kolkata')).toBe('Local time: about 7:30 PM.')
    expect(dateLine(NOW, 'Not/AZone')).toContain('(UTC, UTC+00:00)')
  })
  it('locale block: rupees with lakh/crore for INR, metric outside the US', () => {
    const b = localeBlock(settings)
    expect(b).toContain('₹')
    expect(b).toContain('lakh/crore')
    expect(b).toContain('metric')
    expect(localeBlock({ timezone: 'America/New_York', locale: 'en-US', currency: 'USD' })).not.toContain('metric')
  })
  it('memory block groups by kind with instructions first', () => {
    const block = memoryBlock([m('Lives in Pune', 'fact'), m('Always reply in Hinglish', 'instruction'), m('Building Ledgerly', 'project')])!
    expect(block.indexOf('Standing instructions')).toBeLessThan(block.indexOf('Projects'))
    expect(block.indexOf('Projects')).toBeLessThan(block.indexOf('Facts'))
    expect(memoryBlock([])).toBeUndefined()
  })
  it('profile block handles empty and filled profiles', () => {
    expect(profileBlock(undefined, 'Asha')).toContain('Name: Asha. No profile yet')
    const filled = profileBlock({ markdown: '## Work\n- Indie iOS dev', updatedAt: 1, interviewDone: true })
    expect(filled).toContain('## Work')
    expect(filled).toContain('trust it over general assumptions')
  })
  it('style block lists rules and examples, or nothing', () => {
    expect(styleBlock({ rules: [], examples: [], updatedAt: 0 })).toBeUndefined()
    const s = styleBlock({ rules: ['No closing summaries'], examples: [{ good: 'Buy the M4 Air.', bad: 'It depends on your needs.', note: 'commit' }], updatedAt: 1 })!
    expect(s).toContain('- No closing summaries')
    expect(s).toContain('Good: Buy the M4 Air.')
    expect(s).toContain('Not: It depends')
  })
  it('turn block steers by task, effort and tools', () => {
    const web = turnBlock({ taskType: 'research', effort: 'balanced', tools: ['web_search'], freshFacts: true })
    expect(web).toContain('search before answering')
    const noWeb = turnBlock({ taskType: 'research', effort: 'balanced', tools: [], freshFacts: true })
    expect(noWeb).toContain('cannot browse')
    expect(turnBlock({ taskType: 'math', effort: 'deep', tools: ['run_code'], freshFacts: false })).toContain('run_code')
  })
})

describe('system message assembly', () => {
  const base: PromptInput = {
    now: NOW,
    settings,
    profile: { markdown: '## Work\n- Solo app builder', updatedAt: 1, interviewDone: false },
    style: { rules: ['Lead with the verdict'], examples: [], updatedAt: 1 },
    memories: [m('Vegetarian', 'preference')],
    summary: '- Decided on Expo',
    instructions: 'Answer in short bullets',
    assistant: { name: 'Coder', instructions: 'Senior engineer.' },
    project: { name: 'PocketMind', instructions: 'Native iOS app' },
    turn: { taskType: 'coding', effort: 'balanced', tools: [], freshFacts: false },
  }

  it('stable message is byte-identical through the day; volatile one changes', () => {
    const later = { ...base, now: new Date(NOW.getTime() + 3 * 3_600_000), memories: [m('Other', 'fact')] }
    expect(stableSystemPrompt(later)).toBe(stableSystemPrompt(base))
    expect(volatileSystemPrompt(later)).not.toBe(volatileSystemPrompt(base))
  })
  it('contains every layer in order: persona → assistant → project → chat → profile → style → locale → date', () => {
    const s = stableSystemPrompt(base)
    const order = ['You are PocketMind', '## Active assistant: Coder', '## Project: PocketMind', '## Instructions for this chat', '## About the owner', '## How the owner likes answers', "## Owner's settings", 'Today is']
    const idx = order.map((x) => s.indexOf(x))
    expect(idx.every((i) => i >= 0)).toBe(true)
    expect([...idx].sort((a, b) => a - b)).toEqual(idx)
  })
  it('volatile holds time, turn guidance, memories, summary', () => {
    const v = volatileSystemPrompt(base)
    for (const x of ['Local time', '## This turn', '## Memories relevant', '## Summary of earlier conversation']) expect(v).toContain(x)
  })
  it('builds two system messages', () => {
    const msgs = buildSystemMessages(base)
    expect(msgs.map((x) => x.role)).toEqual(['system', 'system'])
  })
})

const opts = (o: Partial<TurnInput['options']> = {}): TurnInput['options'] => ({ model: 'auto', effort: 'auto', webSearch: 'auto', verify: false, ...o })
const turn = (text: string, o: Partial<TurnInput['options']> = {}, extra: Partial<TurnInput> = {}): TurnInput => ({
  conversationId: 'conv1',
  history: [msg('user', text)],
  userText: text,
  attachments: undefined,
  options: opts(o),
  ...extra,
})

describe('planTurn', () => {
  beforeEach(() => store.reset())

  it('small talk skips the router and memory entirely', async () => {
    const ctx = fakeRunContext()
    const plan = await planTurn(turn('thanks!'), ctx)
    expect(ctx.models.calls).toHaveLength(0)
    expect(ctx.models.embedCalls).toHaveLength(0)
    expect(plan).toMatchObject({ model: DEFAULT_ROUTING.quick, tools: [], effort: 'quick', taskType: 'chat' })
  })

  it('routes, recalls relevant memories and assembles the prompt', async () => {
    const ctx = fakeRunContext()
    putProfile(ctx, { markdown: '## Basics\n- Based in Pune', updatedAt: 1, interviewDone: true })
    putStyle(ctx, { rules: ['Prices in rupees first'], examples: [], updatedAt: 1 })
    insertMemory(ctx.db, { text: 'Wants a laptop for Xcode work under ₹1.2 lakh', kind: 'goal', source: 'auto', embedding: fakeEmbed('wants laptop xcode work under lakh') }, NOW.getTime())
    insertMemory(ctx.db, { text: 'Has a dog named Bruno', kind: 'person', source: 'auto', embedding: fakeEmbed('has dog named bruno') }, NOW.getTime())
    insertMemory(ctx.db, { text: 'Never suggest Windows laptops', kind: 'instruction', source: 'manual' }, NOW.getTime())
    ctx.models.jsonReplies.router = { taskType: 'research', complexity: 'medium', freshFacts: true, tools: ['web'], accounts: [], highStakes: true, deepResearch: false, reason: 'Laptop prices change; search' }

    const plan = await planTurn(turn('which laptop should I buy for xcode work'), ctx)
    expect(plan.model).toBe(DEFAULT_ROUTING.research)
    expect(plan.effort).toBe('balanced')
    expect(plan.tools).toEqual(expect.arrayContaining(['web_search', 'remember', 'recall_memory']))
    expect(plan.verify).toBe(true)
    expect(plan.reason).toBe('Laptop prices change; search · balanced')
    const text = systemText(plan.system)
    expect(text).toContain('Based in Pune')
    expect(text).toContain('Prices in rupees first')
    expect(text).toContain('Wants a laptop for Xcode work')
    expect(text).toContain('Never suggest Windows laptops')
    expect(text).not.toContain('Bruno')
    expect(text).toContain('search before answering')
    expect(ctx.steps.find((s) => s.kind === 'memory')?.title).toBe('Recalled 2 memories')
  })

  it('incognito: no memories read, no memory tools', async () => {
    const ctx = fakeRunContext({ incognito: true })
    insertMemory(ctx.db, { text: 'Never suggest Windows laptops', kind: 'instruction', source: 'manual' }, NOW.getTime())
    ctx.models.jsonReplies.router = { taskType: 'chat', complexity: 'medium', freshFacts: false, tools: ['memory'], accounts: [], highStakes: false, deepResearch: false, reason: 'Chat' }
    const plan = await planTurn(turn('remember that I like chai, and tell me a story'), ctx)
    expect(systemText(plan.system)).not.toContain('Windows')
    expect(plan.tools).not.toContain('remember')
    expect(ctx.models.embedCalls).toHaveLength(0)
  })

  it('assistant with memory off skips recall; assistant/project instructions go in the prompt', async () => {
    const ctx = fakeRunContext()
    insertMemory(ctx.db, { text: 'Never suggest Windows laptops', kind: 'instruction', source: 'manual' }, NOW.getTime())
    ctx.models.jsonReplies.router = { taskType: 'writing', complexity: 'low', freshFacts: false, tools: [], accounts: [], highStakes: false, deepResearch: false, reason: 'Translate' }
    const plan = await planTurn({ ...turn('translate: good morning'), assistant: { name: 'Translator', instructions: 'Translate only.', memory: false }, project: { name: 'Trip' } } as TurnInput, ctx)
    const text = systemText(plan.system)
    expect(text).toContain('## Active assistant: Translator')
    expect(text).toContain('## Project: Trip')
    expect(text).not.toContain('Windows')
  })

  it('uses the pinned model for image understanding despite a legacy override', async () => {
    const ctx = fakeRunContext()
    ctx.models.jsonReplies.router = { taskType: 'quick', complexity: 'low', freshFacts: false, tools: [], accounts: [], highStakes: false, deepResearch: false, reason: 'Look' }
    const plan = await planTurn(turn('what is this?', { model: 'old/model' }, { attachments: [{ id: 'a', kind: 'image', name: 'x.jpg', mime: 'image/jpeg', size: 1, url: '/v1/attachments/a' }] }), ctx)
    expect(plan.model).toBe(DEFAULT_ROUTING.vision)
  })

  it('does not automatically delegate a sensitive question to public research', async () => {
    const ctx = fakeRunContext()
    ctx.models.jsonReplies.router = { taskType: 'research', complexity: 'high', freshFacts: true, tools: ['web'], accounts: [], highStakes: false, deepResearch: true, reason: 'Report' }
    const plan = await planTurn(turn('Do deep research on my private medical record', { webSearch: 'on' }), ctx)
    expect(plan.delegate).toBeUndefined()
    expect(plan.reason).toContain('out of public search')
  })

  it('interview conversations get the interviewer persona and the profile tool', async () => {
    const ctx = fakeRunContext()
    putInterview(ctx, { conversationId: 'conv1', startedAt: 0 })
    const plan = await planTurn(turn('I build iOS apps, mainly PocketMind'), ctx)
    expect(plan.reason).toBe('About-me interview')
    expect(ctx.webOff).toBe(true)
    expect(plan.tools).toEqual(['update_profile', 'remember'])
    expect(systemText(plan.system)).toContain('ONE sharp, specific question')
    expect(ctx.models.calls).toHaveLength(0)
  })

  it('is exported through the module hooks', () => {
    expect(harness.hooks.planTurn).toBe(planTurn)
    expect(harness.migrations.length).toBeGreaterThan(0)
  })
})
