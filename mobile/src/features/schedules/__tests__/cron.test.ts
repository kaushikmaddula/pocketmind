import { buildCron, DEFAULT_SCHEDULE, describeCron, formatTime, isValidCron, parseCron, type FriendlySchedule } from '../cron'

const s = (patch: Partial<FriendlySchedule>): FriendlySchedule => ({ ...DEFAULT_SCHEDULE, ...patch })

describe('cron builder', () => {
  it('builds every friendly shape', () => {
    expect(buildCron(s({ frequency: 'daily', hour: 7, minute: 30 }))).toBe('30 7 * * *')
    expect(buildCron(s({ frequency: 'weekdays', hour: 9, minute: 0 }))).toBe('0 9 * * 1-5')
    expect(buildCron(s({ frequency: 'weekly', hour: 18, minute: 5, days: [5, 1, 1] }))).toBe('5 18 * * 1,5')
    expect(buildCron(s({ frequency: 'weekly', days: [] }))).toBe('30 7 * * 1')
    expect(buildCron(s({ frequency: 'monthly', dayOfMonth: 31, hour: 8, minute: 0 }))).toBe('0 8 28 * *')
    expect(buildCron(s({ frequency: 'hourly', minute: 15 }))).toBe('15 * * * *')
    expect(buildCron(s({ frequency: 'every_hours', everyHours: 6, minute: 0 }))).toBe('0 */6 * * *')
  })

  it('clamps out-of-range values', () => {
    expect(buildCron(s({ frequency: 'daily', hour: 25, minute: -3 }))).toBe('0 23 * * *')
    expect(buildCron(s({ frequency: 'every_hours', everyHours: 40 }))).toBe('30 */12 * * *')
  })

  it('round-trips through parseCron', () => {
    const shapes: FriendlySchedule[] = [
      s({ frequency: 'daily', hour: 7, minute: 30 }),
      s({ frequency: 'weekdays', hour: 9, minute: 0 }),
      s({ frequency: 'weekly', hour: 18, minute: 5, days: [0, 3] }),
      s({ frequency: 'monthly', dayOfMonth: 15, hour: 8, minute: 0 }),
    ]
    for (const shape of shapes) {
      const parsed = parseCron(buildCron(shape))!
      expect(buildCron(parsed)).toBe(buildCron(shape))
      expect(parsed.frequency).toBe(shape.frequency)
    }
  })

  it('returns null for crons the editor cannot show', () => {
    expect(parseCron('0 9 1 1 *')).toBeNull()
    expect(parseCron('*/5 * * * *')).toBeNull()
    expect(parseCron('0 9 * *')).toBeNull()
    expect(parseCron('0 9 31 * *')).toBeNull()
    expect(parseCron('0 */30 * * *')).toBeNull()
  })

  it('treats 7 as Sunday', () => {
    expect(parseCron('0 10 * * 7')?.days).toEqual([0])
  })

  it('describes schedules in plain words', () => {
    expect(describeCron('30 7 * * *')).toBe('Every day at 7:30 AM')
    expect(describeCron('0 9 * * 1-5')).toBe('Weekdays at 9:00 AM')
    expect(describeCron('0 18 * * 0')).toBe('Every Sun at 6:00 PM')
    expect(describeCron('0 0 * * 0,1,2,3,4,5,6')).toBe('Every day at 12:00 AM')
    expect(describeCron('0 8 1 * *')).toBe('Monthly on day 1 at 8:00 AM')
    expect(describeCron('0 * * * *')).toBe('Every hour')
    expect(describeCron('0 */6 * * *')).toBe('Every 6 hours')
    expect(describeCron('0 9 1 1 *')).toBe('Custom (0 9 1 1 *)')
  })

  it('validates cron syntax', () => {
    expect(isValidCron('30 7 * * *')).toBe(true)
    expect(isValidCron('*/15 9-17 * * 1-5')).toBe(true)
    expect(isValidCron('30 7 * *')).toBe(false)
    expect(isValidCron('a b c d e')).toBe(false)
  })

  it('formats 12-hour times', () => {
    expect(formatTime(0, 5)).toBe('12:05 AM')
    expect(formatTime(12, 0)).toBe('12:00 PM')
    expect(formatTime(23, 59)).toBe('11:59 PM')
  })
})
