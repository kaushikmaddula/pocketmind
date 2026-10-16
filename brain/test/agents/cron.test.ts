import { describe, expect, it } from 'vitest'
import { CronError, describeCron, nextRun, nextRuns, parseCron } from '../../src/agents/cron'
import { formatLocal, isoInZone, localDayRange, parseDateTime, tzOffsetMs, zonedToUtc } from '../../src/agents/lib/time'

const IST = 'Asia/Kolkata'
/** 2026-10-16 10:00 IST */
const NOW = Date.UTC(2026, 9, 16, 4, 30)
const iso = (t: number | undefined) => (t === undefined ? undefined : isoInZone(t, IST))

describe('parseCron', () => {
  it('parses lists, ranges, steps and names', () => {
    const c = parseCron('*/15 9-17 * JAN,mar mon-fri')
    expect(c.minutes).toEqual([0, 15, 30, 45])
    expect(c.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17])
    expect([...c.months].sort((a, b) => a - b)).toEqual([1, 3])
    expect([...c.dows].sort()).toEqual([1, 2, 3, 4, 5])
    expect(c.domRestricted).toBe(false)
    expect(c.dowRestricted).toBe(true)
  })

  it('treats 7 as Sunday and supports start/step', () => {
    expect([...parseCron('0 0 * * 7').dows]).toEqual([0])
    expect([...parseCron('0 0 * * 5-7').dows].sort()).toEqual([0, 5, 6])
    expect(parseCron('5/20 * * * *').minutes).toEqual([5, 25, 45])
  })

  it('expands macros', () => {
    expect(parseCron('@daily').minutes).toEqual([0])
    expect(parseCron('@hourly').hours).toHaveLength(24)
    expect([...parseCron('@weekly').dows]).toEqual([0])
  })

  it('rejects bad expressions with readable errors', () => {
    expect(() => parseCron('* * * *')).toThrow(/5 fields/)
    expect(() => parseCron('60 * * * *')).toThrow(CronError)
    expect(() => parseCron('* 24 * * *')).toThrow(/out of range/)
    expect(() => parseCron('* * * * FUNDAY')).toThrow(/not a valid day of week/)
    expect(() => parseCron('5-1 * * * *')).toThrow(/backwards/)
    expect(() => parseCron('*/0 * * * *')).toThrow(/positive/)
    expect(() => parseCron('1,,2 * * * *')).toThrow(/empty/)
  })
})

describe('nextRun in IST', () => {
  it('daily 07:30 → tomorrow 07:30 when it is 10:00 now', () => {
    expect(iso(nextRun(parseCron('30 7 * * *'), NOW, IST))).toBe('2026-10-17T07:30:00+05:30')
  })

  it('later today when the time has not passed yet', () => {
    expect(iso(nextRun(parseCron('0 18 * * *'), NOW, IST))).toBe('2026-10-16T18:00:00+05:30')
  })

  it('is strictly after the given instant', () => {
    const at = nextRun(parseCron('0 10 * * *'), NOW, IST)
    expect(iso(at)).toBe('2026-10-17T10:00:00+05:30')
  })

  it('weekdays skip the weekend (16 Oct 2026 is a Friday)', () => {
    const runs = nextRuns(parseCron('0 9 * * 1-5'), NOW, IST, 3).map(iso)
    expect(runs).toEqual(['2026-10-19T09:00:00+05:30', '2026-10-20T09:00:00+05:30', '2026-10-21T09:00:00+05:30'])
  })

  it('day-of-month OR day-of-week when both are restricted (Vixie semantics)', () => {
    // 1st of the month OR any Monday
    const runs = nextRuns(parseCron('0 8 1 * 1'), NOW, IST, 3).map(iso)
    expect(runs).toEqual(['2026-10-19T08:00:00+05:30', '2026-10-26T08:00:00+05:30', '2026-11-01T08:00:00+05:30'])
  })

  it('finds rare dates (29 Feb) and returns undefined for impossible ones', () => {
    expect(iso(nextRun(parseCron('0 0 29 2 *'), NOW, IST))).toBe('2028-02-29T00:00:00+05:30')
    expect(nextRun(parseCron('0 0 31 2 *'), NOW, IST)).toBeUndefined()
  })

  it('every 15 minutes', () => {
    const runs = nextRuns(parseCron('*/15 * * * *'), NOW + 60_000, IST, 3).map(iso)
    expect(runs).toEqual(['2026-10-16T10:15:00+05:30', '2026-10-16T10:30:00+05:30', '2026-10-16T10:45:00+05:30'])
  })

  it('handles DST gaps in other zones (New York, 8 Mar 2026: 02:00–03:00 does not exist)', () => {
    const NY = 'America/New_York'
    const from = Date.UTC(2026, 2, 7, 12) // 7 Mar
    const runs = nextRuns(parseCron('30 2 * * *'), from, NY, 2).map((t) => isoInZone(t, NY))
    expect(runs).toEqual(['2026-03-09T02:30:00-04:00', '2026-03-10T02:30:00-04:00'])
  })
})

describe('describeCron', () => {
  it('reads common shapes in plain English', () => {
    expect(describeCron(parseCron('30 7 * * *'))).toBe('Every day at 07:30')
    expect(describeCron(parseCron('0 9 * * 1-5'))).toBe('Weekdays at 09:00')
    expect(describeCron(parseCron('0 18 * * 0'))).toBe('Every Sunday at 18:00')
    expect(describeCron(parseCron('*/30 * * * *'))).toBe('Every 30 minutes')
    expect(describeCron(parseCron('0 10 1 * *'))).toBe('Day 1 of every month at 10:00')
    expect(describeCron(parseCron('@daily'))).toBe('Every day at 00:00')
  })
})

describe('time helpers', () => {
  it('IST offset is +5:30', () => {
    expect(tzOffsetMs(NOW, IST)).toBe(19_800_000)
  })

  it('parses local wall-clock strings in the owner zone', () => {
    expect(parseDateTime('2026-10-17T09:00', IST)).toBe(Date.UTC(2026, 9, 17, 3, 30))
    expect(parseDateTime('2026-10-17', IST)).toBe(Date.UTC(2026, 9, 16, 18, 30))
    expect(parseDateTime('2026-10-17T09:00:00Z', IST)).toBe(Date.UTC(2026, 9, 17, 9, 0))
    expect(parseDateTime('2026-10-17T09:00+05:30', IST)).toBe(Date.UTC(2026, 9, 17, 3, 30))
    expect(parseDateTime(1792160971, IST)).toBe(1792160971000)
    expect(parseDateTime('tomorrow', IST)).toBeUndefined()
  })

  it('zonedToUtc rejects times inside a DST gap', () => {
    expect(zonedToUtc(2026, 3, 8, 2, 30, 'America/New_York')).toBeUndefined()
  })

  it('local day range', () => {
    const r = localDayRange(NOW, IST)
    expect(isoInZone(r.start, IST)).toBe('2026-10-16T00:00:00+05:30')
    expect(r.end - r.start).toBe(86_400_000)
  })

  it('formats for people', () => {
    expect(formatLocal(Date.UTC(2026, 9, 17, 3, 30), IST)).toMatch(/Sat.*17 Oct 2026.*09:00/)
  })
})
