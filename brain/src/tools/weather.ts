/** weather: current conditions, air quality and a 1–7 day forecast from Open-Meteo (free, no key). */
import type { Tool } from '../contracts'
import { geocode, placeLabel, type Place } from './util/geo'
import { getJson } from './util/net'
import { int, str } from './util/text'

const WMO: Record<number, string> = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light showers', 81: 'Showers',
  82: 'Violent showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm',
  96: 'Thunderstorm with hail', 99: 'Severe thunderstorm with hail',
}
export const weatherText = (code: number | undefined) => (code === undefined ? '?' : (WMO[code] ?? `Code ${code}`))

/** US AQI bands (what Open-Meteo reports) */
export function aqiBand(aqi: number): string {
  if (aqi <= 50) return 'Good'
  if (aqi <= 100) return 'Moderate'
  if (aqi <= 150) return 'Unhealthy for sensitive groups'
  if (aqi <= 200) return 'Unhealthy'
  if (aqi <= 300) return 'Very unhealthy'
  return 'Hazardous'
}

interface Forecast {
  timezone: string
  current?: Record<string, number | string>
  current_units?: Record<string, string>
  daily?: Record<string, (number | string)[]>
}

interface AirQuality {
  current?: { us_aqi?: number; pm2_5?: number; pm10?: number }
}

export const weather: Tool = {
  name: 'weather',
  description:
    'Current weather, air quality (AQI) and the forecast for up to 7 days for any place, by name ("Hyderabad", ' +
    '"Gachibowli, Hyderabad", "Paris, France") or coordinates. Defaults to the owner\'s city when they don\'t say. ' +
    'Use it for any question about weather, rain, temperature, umbrellas, travel or outdoor plans.',
  parameters: {
    type: 'object',
    properties: {
      location: { type: 'string', description: 'Place name, optionally with state/country after a comma.' },
      latitude: { type: 'number' },
      longitude: { type: 'number' },
      days: { type: 'integer', minimum: 1, maximum: 7, description: 'Forecast days including today (default 7).' },
    },
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Checking the weather${str(args.location) ? ` in ${str(args.location)}` : ''}`,
  async run(args, ctx) {
    const days = int(args.days, 7, 1, 7)
    let place: Place
    const lat = typeof args.latitude === 'number' ? args.latitude : undefined
    const lon = typeof args.longitude === 'number' ? args.longitude : undefined
    if (lat !== undefined && lon !== undefined) {
      place = { name: `${lat.toFixed(3)}, ${lon.toFixed(3)}`, latitude: lat, longitude: lon }
    } else {
      const loc = str(args.location) || defaultCity(ctx)
      if (!loc) return { content: 'Which place? Pass `location`.', isError: true }
      place = await geocode(loc, { signal: ctx.signal })
    }
    const q = `latitude=${place.latitude}&longitude=${place.longitude}`
    const [fc, aq] = await Promise.all([
      getJson<Forecast>(
        `https://api.open-meteo.com/v1/forecast?${q}&timezone=auto&forecast_days=${days}` +
          '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,is_day' +
          '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,uv_index_max,sunrise,sunset,wind_speed_10m_max',
        { signal: ctx.signal },
      ),
      getJson<AirQuality>(`https://air-quality-api.open-meteo.com/v1/air-quality?${q}&current=us_aqi,pm2_5,pm10`, { signal: ctx.signal }).catch(() => undefined),
    ])
    return { content: formatWeather(place, fc, aq), citations: [{ url: 'https://open-meteo.com/', title: 'Open-Meteo forecast' }] }
  },
}

function defaultCity(ctx: Parameters<Tool['run']>[1]): string {
  try {
    const tz = ctx.settings().timezone
    if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') return 'Hyderabad'
    return tz?.split('/').pop()?.replace(/_/g, ' ') ?? ''
  } catch {
    return 'Hyderabad'
  }
}

export function formatWeather(place: Place, fc: Forecast, aq?: AirQuality): string {
  const c = fc.current ?? {}
  const lines: string[] = [`Weather for ${placeLabel(place)} (local time ${String(c.time ?? '').replace('T', ' ')}, ${fc.timezone})`]
  if (c.temperature_2m !== undefined) {
    lines.push(
      `Now: ${weatherText(Number(c.weather_code))}, ${c.temperature_2m}°C (feels ${c.apparent_temperature}°C), humidity ${c.relative_humidity_2m}%, ` +
        `wind ${c.wind_speed_10m} km/h (gusts ${c.wind_gusts_10m} km/h)${Number(c.precipitation) > 0 ? `, ${c.precipitation} mm rain now` : ''}`,
    )
  }
  const a = aq?.current
  if (a?.us_aqi !== undefined) lines.push(`Air quality: US AQI ${a.us_aqi} (${aqiBand(a.us_aqi)}), PM2.5 ${a.pm2_5} µg/m³, PM10 ${a.pm10} µg/m³`)
  const d = fc.daily
  if (d?.time) {
    lines.push('', 'Forecast:')
    d.time.forEach((day, i) => {
      const date = new Date(`${day}T12:00:00Z`)
      const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
      const rain = Number(d.precipitation_probability_max?.[i] ?? 0)
      const mm = Number(d.precipitation_sum?.[i] ?? 0)
      lines.push(
        `- ${label} (${day}): ${weatherText(Number(d.weather_code?.[i]))}, ${d.temperature_2m_min?.[i]}–${d.temperature_2m_max?.[i]}°C, ` +
          `rain ${rain}%${mm ? ` (${mm} mm)` : ''}, UV ${d.uv_index_max?.[i]}, sunrise ${String(d.sunrise?.[i] ?? '').slice(11)} sunset ${String(d.sunset?.[i] ?? '').slice(11)}`,
      )
    })
  }
  return lines.join('\n')
}
