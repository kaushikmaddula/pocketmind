import { chatCapabilities, DEFAULT_OPTIONS, getDraft, setDraft, toChatOptions, useComposer } from '../composer-store'
import { calendarDays, fraction } from '../usage'

describe('chat preferences', () => {
  it('honors the Brain search default unless the owner explicitly overrides it', () => {
    expect(JSON.parse(JSON.stringify(toChatOptions(DEFAULT_OPTIONS)))).not.toHaveProperty('webSearch')
    expect(toChatOptions({ ...DEFAULT_OPTIONS, webSearch: 'off' }).webSearch).toBe('off')
  })

  it('uses explicit research, verification, and project options without retaining council models', () => {
    const opts = { ...DEFAULT_OPTIONS, research: true, verify: true, council: ['a', 'b'], projectId: 'p' }
    expect(toChatOptions(opts)).toMatchObject({ research: true, verify: true, effort: 'deep', webSearch: 'on', projectId: 'p', council: undefined })
    expect(toChatOptions({ ...opts, research: false })).toMatchObject({ webSearch: 'off', council: ['a', 'b'] })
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
    expect(chatCapabilities(me)).toMatchObject({ research: false, council: true, search: false })
    expect(chatCapabilities({ ...me, features: [...me.features, 'research', 'project_memory'] })).toMatchObject({ research: true, council: true, projectMemory: true })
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
