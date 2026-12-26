/** A chart is data, never executable Chart.js settings. Only these fields cross into the renderer. */
export type ChartKind = 'bar' | 'line' | 'area' | 'pie' | 'scatter'
export interface ChartPoint {
  x: string
  y: number | null
  slot: number
}
export interface Chart {
  type: ChartKind
  title: string
  xLabel: string
  yLabel: string
  categories: string[]
  series: { name: string; points: ChartPoint[] }[]
}
export type ChartResult = { ok: true; chart: Chart } | { ok: false; message: string }

const MAX_POINTS = 2000
const MAX_SERIES = 12
const TOO_LARGE = 'This chart is too large to display. Ask for up to 12 series and 2,000 points in total.'
const MALFORMED = 'Ask for a chart with labeled categories and numeric values.'
class InvalidChart extends Error {}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {}

function label(v: unknown, fallback = ''): string {
  if (Array.isArray(v)) v = v.filter((s) => typeof s === 'string').slice(0, 4).join(' ')
  if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) return fallback
  const s = String(v).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()
  if (s.length > 240) throw new InvalidChart('A chart label is too long. Ask for shorter labels.')
  return s || fallback
}

function number(v: unknown): number {
  if (typeof v === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim())) v = Number(v)
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e100) throw new InvalidChart(MALFORMED)
  return v
}

function axis(config: unknown, legacy: unknown, fallback: string): string {
  const text = label(obj(config).label, label(config, label(obj(obj(legacy).title).text, fallback)))
  const unit = label(obj(config).unit)
  return unit ? `${text} (${unit})` : text
}

/** Accept the Brain's series[].data[{x,y}] as well as saved Chart.js labels and datasets. */
export function parseChart(raw: string): ChartResult {
  if (typeof raw !== 'string' || raw.length > 1_000_000) return { ok: false, message: TOO_LARGE }
  try {
    const spec = obj(JSON.parse(raw))
    const data = obj(spec.data)
    const options = obj(spec.options)
    const scales = obj(options.scales)
    const input = spec.series ?? data.datasets
    if (!Array.isArray(input) || !input.length) throw new InvalidChart(MALFORMED)
    if (input.length > MAX_SERIES) throw new InvalidChart(TOO_LARGE)
    const type = spec.type ?? 'bar'
    if (type !== 'bar' && type !== 'line' && type !== 'area' && type !== 'pie' && type !== 'scatter') {
      throw new InvalidChart('Choose a bar, line, area, pie or scatter chart.')
    }
    const labels = Array.isArray(data.labels) ? data.labels : []
    const categories: string[] = []
    const slots = new Map<string, number>()
    let total = 0
    const series = input.map((value, i) => {
      const set = obj(value)
      if (!Array.isArray(set.data) || !set.data.length) throw new InvalidChart(MALFORMED)
      total += set.data.length
      if (total > MAX_POINTS) throw new InvalidChart(TOO_LARGE)
      const occurrences = new Map<string, number>()
      const points = set.data.map((item, j) => {
        const pair = Array.isArray(item) ? { x: item[0], y: item[1] } : obj(item)
        const rawX = pair.x ?? labels[j] ?? j + 1
        const x = label(rawX)
        if (!x) throw new InvalidChart(MALFORMED)
        const value = item !== null && typeof item === 'object' ? pair.y : item
        const y = value === null ? null : number(value)
        // Repeated categories are separate slots. A missing category in one series cannot shift another.
        const occurrence = occurrences.get(x) ?? 0
        occurrences.set(x, occurrence + 1)
        const key = JSON.stringify([x, occurrence])
        if (!slots.has(key)) {
          slots.set(key, categories.length)
          categories.push(x)
        }
        return { x, y, slot: slots.get(key)! }
      })
      if (!points.some((p) => p.y !== null)) throw new InvalidChart('This series has no numeric values.')
      if (type === 'pie' && (points.some((p) => p.y !== null && p.y < 0) || !points.some((p) => p.y !== null && p.y > 0))) {
        throw new InvalidChart('Pie charts need nonnegative values and a positive total. Use a bar chart for signed values.')
      }
      return { name: label(set.name ?? set.label, input.length > 1 ? `Series ${i + 1}` : 'Value'), points }
    })
    return { ok: true, chart: {
      type,
      title: label(spec.title, label(obj(obj(options.plugins).title).text)),
      xLabel: axis(spec.x, scales.x, type === 'scatter' ? 'X' : 'Category'),
      yLabel: axis(spec.y, scales.y, type === 'scatter' ? 'Y' : 'Value'),
      categories,
      series,
    } }
  } catch (e) {
    return { ok: false, message: e instanceof InvalidChart ? e.message : MALFORMED }
  }
}

export function chartRows(chart: Chart) {
  return chart.series.flatMap((s) => s.points.map((p) => ({
    series: s.name,
    x: p.x,
    y: p.y === null ? 'No data' : String(p.y),
  })))
}
