/** Place name → coordinates + timezone via Open-Meteo's free geocoder (no key). India-first for ambiguous names. */
import { BrainError } from '../../contracts'
import { getJson } from './net'

export interface Place {
  name: string
  admin1?: string
  country?: string
  countryCode?: string
  latitude: number
  longitude: number
  timezone?: string
  population?: number
}

interface GeoResponse {
  results?: { name: string; admin1?: string; country?: string; country_code?: string; latitude: number; longitude: number; timezone?: string; population?: number }[]
}

export function placeLabel(p: Place): string {
  return [p.name, p.admin1 && p.admin1 !== p.name ? p.admin1 : '', p.country].filter(Boolean).join(', ')
}

/**
 * "Hyderabad" → Hyderabad, Telangana, India (not Pakistan); "Hyderabad, Pakistan" or "Paris, Texas" honour the
 * qualifier. Picks the most populous match in the preferred country, else the most populous overall.
 */
export async function geocode(query: string, opts: { preferCountry?: string; fetchImpl?: typeof fetch; signal?: AbortSignal } = {}): Promise<Place> {
  const [namePart, ...qualParts] = query.split(',').map((s) => s.trim())
  const name = namePart ?? query
  const qualifier = qualParts.join(' ').toLowerCase()
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=en&format=json`
  const j = await getJson<GeoResponse>(url, { fetchImpl: opts.fetchImpl, signal: opts.signal })
  const results = (j.results ?? []).map((r) => ({
    name: r.name,
    admin1: r.admin1,
    country: r.country,
    countryCode: r.country_code,
    latitude: r.latitude,
    longitude: r.longitude,
    timezone: r.timezone,
    population: r.population,
  }))
  if (!results.length) throw new BrainError('tool_error', `Couldn't find a place called "${query}". Try adding the state or country.`, false, 404)
  const byPop = (a: Place, b: Place) => (b.population ?? 0) - (a.population ?? 0)
  if (qualifier) {
    const q = results.filter((r) =>
      [r.admin1, r.country, r.countryCode].some((v) => v && (v.toLowerCase().includes(qualifier) || qualifier.includes(v.toLowerCase()))),
    )
    if (q.length) return q.sort(byPop)[0] as Place
  }
  const pref = (opts.preferCountry ?? 'IN').toUpperCase()
  const local = results.filter((r) => r.countryCode === pref).sort(byPop)
  const top = [...results].sort(byPop)[0] as Place
  // prefer the home country unless the foreign match is a far bigger city ("London" → UK, "Hyderabad" → India)
  if (local[0] && (local[0].population ?? 0) * 20 >= (top.population ?? 0)) return local[0]
  return top
}
