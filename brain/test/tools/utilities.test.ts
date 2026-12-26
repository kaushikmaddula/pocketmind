import { afterEach, describe, expect, it, vi } from 'vitest'
import { convertCurrency, currencyCode, formatMoney } from '../../src/tools/currency'
import { addTo, calendarDays, formatOffset, getTime, offsetMinutes, parseDateIn, zonedParts, zonedToUtc } from '../../src/tools/time'
import { geocode } from '../../src/tools/util/geo'
import { aqiBand, weather, weatherText } from '../../src/tools/weather'
import { fakeCtx, fakeFetch } from './helpers'

afterEach(() => vi.unstubAllGlobals())

const geoResults = {
  results: [
    { name: 'Hyderabad', admin1: 'Sindh', country: 'Pakistan', country_code: 'PK', latitude: 25.39, longitude: 68.37, timezone: 'Asia/Karachi', population: 1386330 },
    { name: 'Hyderabad', admin1: 'Telangana', country: 'India', country_code: 'IN', latitude: 17.38, longitude: 78.46, timezone: 'Asia/Kolkata', population: 3597816 },
  ],
}

describe('geocode', () => {
  it('prefers India for ambiguous names but honours qualifiers', async () => {
    const f = fakeFetch([['geocoding-api', () => Response.json(geoResults)]])
    expect((await geocode('Hyderabad', { fetchImpl: f })).countryCode).toBe('IN')
    expect((await geocode('Hyderabad, Pakistan', { fetchImpl: f })).countryCode).toBe('PK')
    const none = fakeFetch([['geocoding-api', () => Response.json({})]])
    await expect(geocode('Atlantis', { fetchImpl: none })).rejects.toThrow(/Couldn't find/)
  })
})

describe('weather tool', () => {
  it('formats current conditions, AQI and the forecast', async () => {
    vi.stubGlobal(
      'fetch',
      fakeFetch([
        ['geocoding-api', () => Response.json(geoResults)],
        [
          'api.open-meteo.com/v1/forecast',
          (url) => {
            expect(url).toContain('latitude=17.38')
            return Response.json({
              timezone: 'Asia/Kolkata',
              current: { time: '2026-10-16T17:30', temperature_2m: 27.4, apparent_temperature: 30.1, relative_humidity_2m: 78, precipitation: 0, weather_code: 61, wind_speed_10m: 9.2, wind_gusts_10m: 20 },
              daily: { time: ['2026-10-16', '2026-10-17'], weather_code: [61, 2], temperature_2m_max: [30.1, 31], temperature_2m_min: [21.2, 22], precipitation_sum: [4.2, 0], precipitation_probability_max: [80, 10], uv_index_max: [6.1, 7], sunrise: ['2026-10-16T06:04', '2026-10-17T06:04'], sunset: ['2026-10-16T17:52', '2026-10-17T17:51'] },
            })
          },
        ],
        ['air-quality-api', () => Response.json({ current: { us_aqi: 112, pm2_5: 40.1, pm10: 70 } })],
      ]),
    )
    const res = await weather.run({ location: 'Hyderabad', days: 2 }, fakeCtx())
    expect(res.content).toContain('Weather for Hyderabad, Telangana, India')
    expect(res.content).toContain('Now: Light rain, 27.4°C (feels 30.1°C)')
    expect(res.content).toContain('US AQI 112 (Unhealthy for sensitive groups)')
    expect(res.content).toContain('- Today (2026-10-16): Light rain, 21.2–30.1°C, rain 80% (4.2 mm)')
    expect(res.content).toContain('- Tomorrow (2026-10-17): Partly cloudy')
  })
  it('helpers', () => {
    expect(weatherText(95)).toBe('Thunderstorm')
    expect(aqiBand(42)).toBe('Good')
    expect(aqiBand(301)).toBe('Hazardous')
  })
})

describe('convert_currency', () => {
  it('converts with ECB rates into INR by default, Indian formatting', async () => {
    vi.stubGlobal('fetch', fakeFetch([['api.frankfurter.dev/v1/latest?base=USD&symbols=INR', () => Response.json({ amount: 1, base: 'USD', date: '2026-10-16', rates: { INR: 94.96 } })]]))
    const res = await convertCurrency.run({ amount: 125000, from: 'usd' }, fakeCtx())
    expect(res.content).toContain('$125,000.00 = ₹1,18,70,000.00')
    expect(res.content).toContain('1 USD = 94.96 INR')
  })
  it('falls back to open.er-api for currencies ECB lacks', async () => {
    vi.stubGlobal(
      'fetch',
      fakeFetch([
        ['frankfurter', () => Response.json({ message: 'not found' }, { status: 404 })],
        ['open.er-api.com/v6/latest/AED', () => Response.json({ result: 'success', rates: { INR: 25.85 }, time_last_update_utc: 'Fri, 16 Oct 2026 00:02:31 +0000' })],
      ]),
    )
    const res = await convertCurrency.run({ amount: 100, from: 'AED', to: 'INR' }, fakeCtx())
    expect(res.content).toContain('= ₹2,585.00')
    expect(res.content).toContain('ExchangeRate-API')
  })
  it('codes and formatting', () => {
    expect(currencyCode('rupees')).toBe('INR')
    expect(currencyCode('$')).toBe('USD')
    expect(currencyCode('dogecoin')).toBeUndefined()
    expect(formatMoney(1234567.891, 'INR')).toBe('₹12,34,567.89')
  })
})

describe('time maths', () => {
  it('zones and offsets', () => {
    const d = new Date('2026-10-16T12:00:00Z')
    expect(offsetMinutes(d, 'Asia/Kolkata')).toBe(330)
    expect(formatOffset(330)).toBe('UTC+05:30')
    expect(zonedParts(d, 'Asia/Kolkata')).toMatchObject({ hour: 17, minute: 30 })
    // New York DST ends 1 Nov 2026
    expect(offsetMinutes(new Date('2026-10-31T12:00:00Z'), 'America/New_York')).toBe(-240)
    expect(offsetMinutes(new Date('2026-11-02T12:00:00Z'), 'America/New_York')).toBe(-300)
    expect(zonedToUtc({ year: 2026, month: 11, day: 2, hour: 9, minute: 0 }, 'America/New_York').toISOString()).toBe('2026-11-02T14:00:00.000Z')
  })
  it('calendar days and adding months clamps month ends', () => {
    const now = new Date('2026-10-16T20:00:00Z') // 17 Oct 01:30 IST
    expect(calendarDays(now, parseDateIn('2026-12-25', 'Asia/Kolkata')?.date as Date, 'Asia/Kolkata')).toBe(69)
    const jan31 = parseDateIn('2027-01-31', 'Asia/Kolkata')?.date as Date
    expect(zonedParts(addTo(jan31, { months: 1 }, 'Asia/Kolkata'), 'Asia/Kolkata')).toMatchObject({ year: 2027, month: 2, day: 28 })
    expect(zonedParts(addTo(jan31, { days: 90 }, 'Asia/Kolkata'), 'Asia/Kolkata')).toMatchObject({ year: 2027, month: 5, day: 1 })
    expect(parseDateIn('2026-13-01', 'UTC')).toBeUndefined()
  })
  it('get_time tool: countdown, add, convert', async () => {
    const ctx = fakeCtx({ now: () => new Date('2026-10-16T12:00:00Z') })
    const until = await getTime.run({ date: '2026-12-25' }, ctx)
    expect(until.content).toContain('Now in Asia/Kolkata: Friday, 16 October 2026, 5:30 pm (UTC+05:30)')
    expect(until.content).toContain('Friday, 25 December 2026 is 70 days / 10 weeks 0 days / ~2.3 months after today.')
    const add = await getTime.run({ add: { days: 90 } }, ctx)
    expect(add.content).toContain('Now + 90 days = Thursday, 14 January 2027')
    const conv = await getTime.run({ from: '2026-10-20 21:00', convertTo: 'PST' }, ctx)
    expect(conv.content).toContain('In PST (America/Los_Angeles): Tuesday, 20 October 2026, 8:30 am (UTC-07:00)')
    const tz = await getTime.run({ timezone: 'Europe/London' }, ctx)
    expect(tz.content).toContain('Now in Europe/London: Friday, 16 October 2026, 1:00 pm (UTC+01:00)')
    expect(tz.content).toContain("Owner's time (Asia/Kolkata)")
  })
})
