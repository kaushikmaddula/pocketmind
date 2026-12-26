import { chatCapabilities, DEFAULT_OPTIONS, getDraft, setDraft, toChatOptions, useComposer } from '../composer-store'
import { calendarDays, fraction } from '../usage'

describe('chat preferences', () => {
  it('always sends DeepSeek Flash and defaults search to Exa, including on a legacy Auto setting', () => {
    const expected = { model: 'deepseek/deepseek-v4.1-flash-1214', webSearch: 'on' }
    expect(toChatOptions(DEFAULT_OPTIONS)).toMatchObject(expected)
    expect(toChatOptions(DEFAULT_OPTIONS, 'auto')).toMatchObject(expected)
    expect(toChatOptions(DEFAULT_OPTIONS, 'off').webSearch).toBe('off')
    expect(toChatOptions({ ...DEFAULT_OPTIONS, webSearch: 'off' }, 'on').webSearch).toBe('off')
    expect(toChatOptions({ ...DEFAULT_OPTIONS, webSearch: 'on' }, 'off').webSearch).toBe('on')
  })

  it('ignores stale model choices and restores the search opt-out on leaving research', () => {
    const opts = { ...DEFAULT_OPTIONS, model: 'legacy', research: true, verify: true, council: ['a', 'b'], projectId: 'p' }
    const turn = toChatOptions(opts, 'off')
    expect(turn).toMatchObject({ model: 'deepseek/deepseek-v4.1-flash-1214', research: true, verify: true, effort: 'deep', webSearch: 'on', projectId: 'p' })
    expect(turn).not.toHaveProperty('council')
    expect(toChatOptions({ ...opts, research: false }, 'off')).toMatchObject({ webSearch: 'off' })
  })

  it('keeps follow-up drafts and the search opt-out when a local chat gets its server id', () => {
    useComposer.getState().set('local-queued', { webSearch: 'off' })
    setDraft('local-queued', 'One more thing')
    useComposer.getState().move('local-queued', 'accepted')
    expect(getDraft('local-queued')).toBe('')
    expect(getDraft('accepted')).toBe('One more thing')
    expect(toChatOptions(useComposer.getState().get('accepted')).webSearch).toBe('off')
    setDraft('accepted', '')
  })

  it('clears drafts on opting out of memory and keeps subsequent drafts off disk', () => {
    setDraft('new', 'existing')
    expect(getDraft('new')).toBe('existing')
    useComposer.getState().set('new', { incognito: true })
    expect(getDraft('new')).toBe('')
    setDraft('new', 'private draft')
    expect(getDraft('new')).toBe('')
    useComposer.getState().move('new', 'local-first')
    useComposer.getState().move('local-first', 'server-first')
    expect(toChatOptions(useComposer.getState().get('server-first'))).toMatchObject({ incognito: true, webSearch: 'off' })
    expect(useComposer.getState().get('new').incognito).toBe(false)
  })

  it('does not offer research on an older Brain or one with no Exa credential', () => {
    expect(chatCapabilities().research).toBe(false)
    const me = { version: '2', protocol: 1, timezone: 'UTC', features: ['langgraph', 'module:agents'] }
    expect(chatCapabilities(me)).toMatchObject({ research: false, search: false })
    expect(chatCapabilities({ ...me, features: [...me.features, 'research', 'project_memory'] })).toMatchObject({ research: true, projectMemory: true })
  })
})

describe('usage on the Brain calendar', () => {
  it('includes idle days and uses the owner timezone across year boundaries', () => {
    const rows = [{ day: '2026-12-29', tokens: 12, usd: 0.18 }, { day: '2026-12-20', tokens: 100, usd: 1.01 }]
    const now = Date.parse('2026-12-31T18:40:00Z')
    const days = calendarDays(rows, 7, 'Asia/Kolkata', now)
    expect(days).toHaveLength(7)
    expect(days[0]!.day).toBe('2026-12-26')
    expect(days[6]).toEqual({ day: '2027-01-01', tokens: 0, usd: 0 })
    expect(days[3]).toEqual(rows[0])
    expect(days.reduce((sum, d) => sum + d.tokens, 0)).toBe(12)
    expect(calendarDays(rows, 7, 'America/New_York', now)[6]!.day).toBe('2026-12-31')
  })

  it('keeps all calendar dates over DST and avoids invalid progress bars', () => {
    const days = calendarDays([], 30, 'America/New_York', Date.parse('2026-03-20T04:30:00Z'))
    expect(new Set(days.map((d) => d.day)).size).toBe(30)
    expect(fraction(0, 0)).toBe(0)
    expect(fraction(4, 2)).toBe(1)
    expect(fraction(4, 8)).toBe(0.5)
  })
})
