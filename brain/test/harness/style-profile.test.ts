import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => {
  const real = await vi.importActual<typeof import('../../src/core/api')>('../../src/core/api')
  const fake = await import('./core-fake')
  return { ...real, ...fake.api }
})

import { harness } from '../../src/harness'
import { buildCompactionInput, cleanSummary, summarize } from '../../src/harness/compaction'
import { applyProfileUpdate, profileSections, staticFirstQuestion, updateSection, validateProfileMarkdown } from '../../src/harness/profile'
import { getProfile, getStyle, putProfile, putStyle } from '../../src/harness/state'
import { learnStyle, recentFeedback, refreshStyle, sanitizeCard } from '../../src/harness/style'
import { cleanTitle, titleIfNeeded } from '../../src/harness/title'
import { store } from './core-fake'
import { fakeRouteContext, fakeRunContext, msg, NOW } from './fakes'

describe('style card', () => {
  beforeEach(() => store.reset())

  it('sanitizes cards: caps, dedupes, drops secrets and empties', () => {
    const card = sanitizeCard(
      { rules: ['Lead with the verdict', 'lead with the verdict', '', 'token sk-abcdefghijklmnopqrst', ...Array.from({ length: 20 }, (_, i) => `Rule ${i}`)], examples: [{ good: 'Buy X.' }, { bad: 'only bad' }] },
      5,
    )
    expect(card.rules[0]).toBe('Lead with the verdict')
    expect(card.rules).toHaveLength(12)
    expect(card.rules.some((r) => r.includes('sk-'))).toBe(false)
    expect(card.examples).toEqual([{ good: 'Buy X.' }])
    expect(card.updatedAt).toBe(5)
  })

  it('a 👎 with a reason updates the card through the helper and records the feedback', async () => {
    const ctx = fakeRouteContext()
    const question = msg('user', 'best SIP for me?')
    store.messages.set(question.id, question)
    const answer = msg('assistant', 'It depends on your goals. Consider index funds, debt funds…', { parentId: question.id, model: 'anthropic/claude-sonnet-5.5' })
    ctx.models.jsonReplies.style = { rules: ['Commit to one recommendation with the amount; no "it depends"'], examples: [{ good: 'Put ₹10k/month in a Nifty 50 index fund.', bad: 'It depends on your goals.', note: 'commit' }] }
    const card = await learnStyle(ctx, answer, { rating: -1, reason: 'too generic, just tell me which one' })
    expect(card?.rules).toEqual(['Commit to one recommendation with the amount; no "it depends"'])
    expect(getStyle(ctx).examples).toHaveLength(1)
    const sent = String(ctx.models.calls[0]?.req.messages[1]?.content)
    expect(sent).toContain('best SIP for me?')
    expect(sent).toContain('too generic')
    expect(recentFeedback(ctx.db)).toHaveLength(1)
  })

  it('a bare 👎 is recorded but does not call the helper', async () => {
    const ctx = fakeRouteContext()
    await learnStyle(ctx, msg('assistant', 'answer'), { rating: -1 })
    expect(ctx.models.calls).toHaveLength(0)
    expect(recentFeedback(ctx.db)).toHaveLength(1)
  })

  it('never wipes a working card when the helper returns nothing', async () => {
    const ctx = fakeRouteContext()
    putStyle(ctx, { rules: ['Keep it short'], examples: [], updatedAt: 1 })
    ctx.models.jsonReplies.style = { rules: [], examples: [] }
    await learnStyle(ctx, msg('assistant', 'answer'), { rating: 1 })
    expect(getStyle(ctx).rules).toEqual(['Keep it short'])
  })

  it('weekly refresh rebuilds from recent feedback; onFeedback arms the timers', async () => {
    const ctx = fakeRouteContext()
    ctx.models.jsonReplies.style = { rules: ['Short answers'], examples: [] }
    await harness.onFeedback!(msg('assistant', 'long answer…'), { rating: -1, reason: 'too long' }, ctx)
    expect(ctx.timerMap.has('harness:curate')).toBe(true)
    expect(ctx.timerMap.has('harness:style-refresh')).toBe(true)
    ctx.models.jsonReplies.style = { rules: ['Short answers', 'Use tables for comparisons'], examples: [] }
    const card = await refreshStyle(ctx)
    expect(card?.rules).toHaveLength(2)
    const sent = String(ctx.models.calls.at(-1)?.req.messages[1]?.content)
    expect(sent).toContain('Weekly refresh')
  })

  it('timer handler re-arms and runs the refresh', async () => {
    const ctx = fakeRouteContext()
    await harness.onTimer!('style-refresh', ctx)
    expect(ctx.timerMap.get('harness:style-refresh')).toBe(NOW.getTime() + 7 * 24 * 3_600_000)
    await harness.onTimer!('curate', ctx)
    expect(ctx.timerMap.get('harness:curate')).toBe(NOW.getTime() + 24 * 3_600_000)
  })
})

describe('profile', () => {
  const md = '## Basics\n- Lives in Pune\n\n## Work\n- Indie developer\n'

  it('replaces, appends to and creates sections', () => {
    expect(updateSection(md, 'Work', '- PM at Acme')).toBe('## Basics\n- Lives in Pune\n\n## Work\n- PM at Acme\n')
    expect(updateSection(md, 'basics', '- Speaks Telugu', 'append')).toBe('## Basics\n- Lives in Pune\n- Speaks Telugu\n\n## Work\n- Indie developer\n')
    expect(updateSection(md, 'Goals', '- Ship v2')).toBe(`${md.trim()}\n\n## Goals\n- Ship v2\n`)
    expect(updateSection('', '## Projects', '- PocketMind')).toBe('## Projects\n- PocketMind\n')
    expect(profileSections(md)).toEqual(['Basics', 'Work'])
  })

  it('applyProfileUpdate saves, marks done and refuses secrets', () => {
    const ctx = fakeRunContext()
    applyProfileUpdate(ctx, { section: 'Work', content: '- Builds apps', mode: 'append' })
    const p = applyProfileUpdate(ctx, { section: 'Goals', content: '- Launch by Dec', done: true })
    expect(p.markdown).toContain('## Goals')
    expect(p.interviewDone).toBe(true)
    expect(() => applyProfileUpdate(ctx, { section: 'Money & shopping', content: 'Card 4111 1111 1111 1111' })).toThrow()
  })

  it('validates PUT bodies', () => {
    expect(() => validateProfileMarkdown(42)).toThrow()
    expect(() => validateProfileMarkdown('x'.repeat(20_000))).toThrow()
    expect(validateProfileMarkdown('a\r\nb')).toBe('a\nb')
  })

  it('first question targets the first missing area', () => {
    expect(staticFirstQuestion('')).toContain('what do you do for work')
    expect(staticFirstQuestion(md)).toContain('Which projects are you working on')
  })

  it('update_profile tool updates the profile', async () => {
    const ctx = fakeRunContext()
    const tool = ctx.tools().find((t) => t.name === 'update_profile')!
    const res = await tool.run({ section: 'Projects', content: '- PocketMind: native iOS + Cloudflare Brain', mode: 'append' }, ctx)
    expect(res.isError).toBeFalsy()
    expect(getProfile(ctx).markdown).toContain('PocketMind: native iOS')
  })
})

describe('compaction', () => {
  it('builds a clipped transcript with earlier notes', () => {
    const input = buildCompactionInput([msg('user', 'We picked Expo'), msg('assistant', 'Great, Expo SDK 58.')], '- Goal: ship v2')
    expect(input).toContain('<earlier_notes>\n- Goal: ship v2')
    expect(input).toContain('Owner: We picked Expo')
    expect(input).toContain('Assistant: Great, Expo SDK 58.')
  })
  it('cleans wrapper chatter and rejects empty output', () => {
    expect(cleanSummary('Here are the notes:\n- **Goal**: ship the v2 Brain')).toBe('- **Goal**: ship the v2 Brain')
    expect(cleanSummary('ok')).toBeNull()
  })
  it('summarize falls back to a plain transcript when the helper fails', async () => {
    const ctx = fakeRunContext()
    ctx.models.complete = async () => {
      throw new Error('down')
    }
    const out = await harness.hooks.summarize([msg('user', 'Budget is ₹80k'), msg('assistant', 'Noted')], ctx)
    expect(out).toContain('Budget is ₹80k')
  })
  it('summarize uses the helper output', async () => {
    const ctx = fakeRunContext()
    ctx.models.textReplies.compaction = '- **Facts & numbers**: budget ₹80k'
    expect(await summarize([msg('user', 'Budget is ₹80k')], ctx)).toBe('- **Facts & numbers**: budget ₹80k')
  })
})

describe('titles', () => {
  beforeEach(() => store.reset())
  it('cleans helper titles', () => {
    expect(cleanTitle('Title: "Best laptop under ₹1 lakh for Xcode work!"')).toBe('Best laptop under ₹1 lakh for')
    expect(cleanTitle('**Durable Object reset bug** 🐛')).toBe('Durable Object reset bug')
    expect(cleanTitle('\n\n')).toBeNull()
  })
  it('titles a chat after its first exchange only, and emits a title event', async () => {
    const ctx = fakeRunContext()
    store.conversations.set('conv1', { id: 'conv1', title: 'which laptop for xcode', createdAt: 0, updatedAt: 0 })
    store.messages.set('u1', msg('user', 'which laptop for xcode', { id: 'u1' }))
    ctx.models.textReplies.title = 'Laptop for Xcode under ₹1 lakh'
    expect(await titleIfNeeded(ctx, 'conv1', 'which laptop for xcode', 'Get the M4 Air')).toBe('Laptop for Xcode under ₹1 lakh')
    expect(store.conversations.get('conv1')?.title).toBe('Laptop for Xcode under ₹1 lakh')
    expect(ctx.events).toContainEqual({ type: 'title', conversationId: 'conv1', title: 'Laptop for Xcode under ₹1 lakh' })
    store.messages.set('u2', msg('user', 'next question', { id: 'u2' }))
    expect(await titleIfNeeded(ctx, 'conv1', 'next question', 'answer')).toBeNull()
  })
  it('never overwrites a title the owner set', async () => {
    const ctx = fakeRunContext()
    store.conversations.set('conv1', { id: 'conv1', title: 'My laptop hunt', createdAt: 0, updatedAt: 0, renamed: true } as never)
    store.messages.set('u1', msg('user', 'which laptop', { id: 'u1' }))
    ctx.models.textReplies.title = 'Laptop pick'
    expect(await titleIfNeeded(ctx, 'conv1', 'which laptop', 'M4 Air')).toBeNull()
    expect(store.conversations.get('conv1')?.title).toBe('My laptop hunt')
    expect(ctx.events.some((e) => e.type === 'title')).toBe(false)
  })
})

describe('module wiring', () => {
  it('afterTurn never throws even when everything fails', async () => {
    const ctx = fakeRunContext()
    ctx.models.json = async () => {
      throw new Error('down')
    }
    ctx.models.complete = async () => {
      throw new Error('down')
    }
    const userMessage = msg('user', 'I moved to Pune last week')
    const assistantMessage = msg('assistant', 'Nice!')
    await expect(
      harness.hooks.afterTurn(
        {
          conversationId: 'conv1',
          userMessage,
          assistantMessage,
          plan: { model: 'x', fallbacks: [], effort: 'quick', system: [], tools: [], verify: false, reason: '', taskType: 'chat' },
          transcript: [],
        },
        ctx,
      ),
    ).resolves.toBeUndefined()
  })
  it('profile survives a round trip through state', () => {
    const ctx = fakeRouteContext()
    putProfile(ctx, { markdown: '## Work\n- x', updatedAt: 1, interviewDone: false })
    expect(getProfile(ctx).markdown).toBe('## Work\n- x')
  })
})
