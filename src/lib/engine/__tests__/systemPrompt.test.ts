import { describe, expect, it } from 'vitest'
import {
  buildSystemMessages,
  dateLine,
  DEFAULT_SYSTEM_PROMPT,
  stableSystemPrompt,
  SUMMARY_HEADING,
  timeLine,
  utcOffset,
  volatileSystemPrompt,
  WEB_SEARCH_POLICY,
} from '../systemPrompt'

const clock = { now: new Date('2026-10-09T14:37:00Z'), timeZone: 'Asia/Kolkata', locale: 'en-IN' }

describe('default system prompt', () => {
  it('keeps the persona and carries answer-style and formatting guidance', () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain('You are PocketMind')
    expect(DEFAULT_SYSTEM_PROMPT).toMatch(/match length to the question/i)
    expect(DEFAULT_SYSTEM_PROMPT).toMatch(/no filler/i)
    expect(DEFAULT_SYSTEM_PROMPT).toMatch(/disclaimers/i)
    expect(DEFAULT_SYSTEM_PROMPT).toMatch(/clarifying question only when/i)
    expect(DEFAULT_SYSTEM_PROMPT).toContain('Markdown')
    expect(DEFAULT_SYSTEM_PROMPT).toMatch(/headings only for long answers/i)
    expect(DEFAULT_SYSTEM_PROMPT).toMatch(/table to compare/i)
    expect(DEFAULT_SYSTEM_PROMPT).toMatch(/fenced blocks with a language tag/i)
  })

  it('stays compact (it is paid for on every turn)', () => {
    expect(DEFAULT_SYSTEM_PROMPT.length).toBeLessThan(1400)
  })
})

describe('date and time context', () => {
  it('gives the date, time zone with offset, and locale', () => {
    expect(dateLine(clock)).toBe(
      'Today is Friday, October 9, 2026 (time zone Asia/Kolkata, UTC+05:30). User locale: en-IN; follow its conventions for dates, numbers, units and currency unless asked otherwise.',
    )
  })

  it('rounds the local time down to the quarter hour', () => {
    expect(timeLine(clock)).toBe('Local time: about 8:00 PM.')
    expect(timeLine({ ...clock, now: new Date('2026-10-09T14:44:59Z') })).toBe('Local time: about 8:00 PM.')
    expect(timeLine({ ...clock, now: new Date('2026-10-09T14:45:00Z') })).toBe('Local time: about 8:15 PM.')
  })

  it('formats UTC offsets, including negative and half-hour zones', () => {
    const at = new Date('2026-01-15T12:00:00Z')
    expect(utcOffset(at, 'America/New_York')).toBe('UTC-05:00')
    expect(utcOffset(at, 'Asia/Kathmandu')).toBe('UTC+05:45')
    expect(utcOffset(at, 'UTC')).toBe('UTC+00:00')
  })
})

describe('system messages', () => {
  it('puts instructions + date first and everything volatile second', () => {
    const [first, second] = buildSystemMessages({
      memoryPrompt: '## What you know about the user\n- Lives in Pune',
      summary: '- Planning a Japan trip',
      webSearch: true,
      clock,
    })
    expect(first).toEqual({ role: 'system', content: `${DEFAULT_SYSTEM_PROMPT}\n\n${dateLine(clock)}` })
    const parts = second!.content.split('\n\n')
    expect(parts[0]).toBe(timeLine(clock))
    const at = (s: string) => second!.content.indexOf(s)
    expect(at('Lives in Pune')).toBeGreaterThan(0)
    expect(at(SUMMARY_HEADING)).toBeGreaterThan(at('Lives in Pune'))
    expect(at(WEB_SEARCH_POLICY)).toBeGreaterThan(at('Planning a Japan trip'))
  })

  it('leaves optional blocks out', () => {
    expect(volatileSystemPrompt({ memoryPrompt: null, summary: '  ', webSearch: false, clock })).toBe(timeLine(clock))
  })

  it('uses the chat’s own instructions instead of the default', () => {
    expect(stableSystemPrompt({ systemPrompt: '  Answer in French.  ', clock })).toBe(`Answer in French.\n\n${dateLine(clock)}`)
  })
})
