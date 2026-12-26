import { chartRows, parseChart, type Chart, type ChartPoint } from './chart'

interface Colors { bg: string; text: string; dark: boolean }
type Ink = (index: number) => string
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const hex = (s: string, fallback: string) => /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(s) ? s : fallback
const pos = (n: number) => Number(n.toFixed(3))
const short = (s: string) => Array.from(s).length > 10 ? Array.from(s).slice(0, 9).join('') + '…' : s
const tick = (n: number) => n === 0 ? '0' : Math.abs(n) >= 1e6 || Math.abs(n) < 0.001 ? n.toExponential(2) : String(Number(n.toPrecision(5)))
const swatch = (color: string, label: string) => `<span><i style="background:${color}"></i>${escape(label)}</span>`

/** Static local document. No script, external images, navigation or user-provided styles. */
function documentPage(body: string, colors: Colors): string {
  const bg = hex(colors.bg, colors.dark ? '#101116' : '#ffffff')
  const fg = hex(colors.text, colors.dark ? '#f3f4fa' : '#181b27')
  const rule = colors.dark ? '#383b47' : '#dcdfe9'
  const muted = colors.dark ? '#b5bacb' : '#565e73'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:18px 16px 48px;max-width:760px;background:${bg};color:${fg};font:16px/1.45 -apple-system,system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
h1{font-size:22px;letter-spacing:-.4px;line-height:1.25;margin:4px 0 10px}
figure{margin:18px 0}figcaption,caption{text-align:left;font-size:17px;font-weight:600;padding-bottom:10px}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:14px}.legend i{display:inline-block;width:10px;height:10px;margin-right:6px;border-radius:3px}
.scroll{overflow-x:auto}.label,th{font-size:14px;color:${muted};font-weight:500}.x{text-align:center}
svg{display:block;width:100%;height:auto;font-size:11px;fill:${muted};font-family:inherit}.grid{stroke:${rule};stroke-width:1}.axis{stroke:${muted}}
.pie{max-width:228px;margin:0 auto 16px}.axis-label{margin:14px 0 2px}
table{width:100%;border-collapse:collapse;margin-top:26px}td,th{border-bottom:1px solid ${rule};text-align:left;padding:10px 12px 10px 0}tbody th{font-size:15px;color:${fg}}
th:last-child,td:last-child{text-align:right;padding-right:0}td:last-child{font-weight:600}td{font-size:15px}
</style></head><body><main>${body}</main></body></html>`
}

function pie(chart: Chart, ink: Ink): string {
  return chart.series.map((series) => {
    const total = series.points.reduce((n, p) => n + (p.y ?? 0), 0)
    const point = (a: number) => `${pos(110 + 104 * Math.sin(a))} ${pos(110 - 104 * Math.cos(a))}`
    let angle = 0
    const parts = series.points.map((p) => {
      if (!p.y) return ''
      const fraction = p.y / total
      const start = angle
      angle += fraction * Math.PI * 2
      if (fraction === 1) return `<circle cx="110" cy="110" r="104" fill="${ink(p.slot)}"/>`
      return `<path fill="${ink(p.slot)}" d="M110 110 L${point(start)} A104 104 0 ${fraction > 0.5 ? 1 : 0} 1 ${point(angle)} Z"/>`
    }).join('')
    const keys = series.points.map((p) => {
      const share = p.y === null ? 'No data' : `${Number((100 * p.y / total).toFixed(1))}%`
      return swatch(ink(p.slot), `${p.x} · ${share}`)
    }).join('')
    return `<figure><figcaption>${escape(series.name)}</figcaption><svg class="pie" role="img" aria-label="Pie chart. Values in the data table." viewBox="0 0 220 220">${parts}</svg><div class="legend">${keys}</div></figure>`
  }).join('')
}

function cartesian(chart: Chart, ink: Ink): string {
  const { type, series, categories } = chart
  const values = series.flatMap((s) => s.points.map((p) => p.y ?? 0))
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values) || (min === 0 ? 1 : 0)
  const numbers = categories.map(Number)
  const numeric = type !== 'bar' && numbers.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e100)
  const first = Math.min(...numbers)
  const last = Math.max(...numbers)
  const left = 65
  const top = 14
  const height = 186
  const width = numeric ? 276 : Math.min(6000, Math.max(264, categories.length * (type === 'bar' ? Math.max(48, series.length * 14) : 36)))
  const gap = width / categories.length
  const nx = (value: number) => left + 8 + (width - 16) * (first === last ? 0.5 : (value - first) / (last - first))
  const px = (slot: number) => numeric ? nx(numbers[slot]!) : left + (slot + 0.5) * gap
  const py = (value: number) => top + height * ((max - value) / (max - min))
  const baseline = py(0)
  const grid = Array.from({ length: 5 }, (_, i) => {
    const value = max - (max - min) * (i / 4)
    const y = top + height * i / 4
    return `<path class="grid" d="M${left} ${y}h${width}"/><text x="${left - 8}" y="${y + 4}" text-anchor="end">${tick(value)}</text>`
  }).join('')
  const label = (x: number, text: string) => `<text x="${pos(x)}" y="222" text-anchor="middle">${escape(short(text))}</text>`
  const ticks = numeric
    ? Array.from({ length: first === last ? 1 : 4 }, (_, i) => {
        const value = first + (last - first) * (i / 3)
        return label(nx(value), tick(value))
      }).join('')
    : categories.map((s, i) => i % Math.ceil(70 / gap) ? '' : label(px(i), s)).join('')

  const shapes = series.map((s, i) => {
    const fill = ink(i)
    if (type === 'bar') {
      const slot = gap * 0.76 / series.length
      const size = Math.max(0.1, slot * 0.88)
      return s.points.map((p) => {
        if (p.y === null || p.y === 0) return ''
        const x = px(p.slot) + (i - (series.length - 1) / 2) * slot - size / 2
        const y = py(p.y)
        return `<rect fill="${fill}" x="${pos(x)}" y="${pos(Math.min(y, baseline))}" rx="${Math.min(3, size / 4)}" width="${pos(size)}" height="${pos(Math.abs(y - baseline))}"/>`
      }).join('')
    }
    const points = [...s.points].sort((a, b) => px(a.slot) - px(b.slot))
    const marks = points.map((p) => p.y === null ? '' : `<circle cx="${pos(px(p.slot))}" cy="${pos(py(p.y))}" r="${type === 'scatter' ? 4 : 2.8}" fill="${fill}"/>`).join('')
    if (type === 'scatter') return marks
    // Explicit missing values split the path. Never interpolate across an unknown measurement.
    const runs: ChartPoint[][] = [[]]
    for (const p of points) {
      if (p.y === null) runs.push([])
      else runs[runs.length - 1]!.push(p)
    }
    return runs.filter((run) => run.length > 1).map((run) => {
      const line = 'M' + run.map((p) => `${pos(px(p.slot))} ${pos(py(p.y!))}`).join(' L')
      const area = type === 'area' ? `<path fill="${fill}" fill-opacity=".20" d="${line} L${pos(px(run.at(-1)!.slot))} ${pos(baseline)} L${pos(px(run[0]!.slot))} ${pos(baseline)} Z"/>` : ''
      return area + `<path fill="none" stroke="${fill}" stroke-width="2.5" stroke-linejoin="round" d="${line}"/>`
    }).join('') + marks
  }).join('')
  const full = left + width + (numeric ? 32 : 18)
  return `<figure><figcaption class="label axis-label">${escape(chart.yLabel)}</figcaption>
<div class="legend">${series.map((s, i) => swatch(ink(i), s.name)).join('')}</div>
<div class="scroll"><svg role="img" aria-label="${type} chart. Values in the data table." viewBox="0 0 ${full} 236" style="min-width:${full > 410 ? full : 0}px">
${grid}${ticks}<path class="axis" d="M${left} ${pos(baseline)}h${width}"/>${shapes}</svg></div>
<div class="label x">${escape(chart.xLabel)}</div></figure>`
}

export function renderChart(chart: Chart, colors: Colors): string {
  const palette = colors.dark
    ? ['#a6afff', '#60dbb9', '#ffae70', '#ed91c9', '#70cbff', '#ffda78', '#b1d97c', '#c9a4ff', '#ff8787', '#5cd6e1', '#ecb68d', '#a9b1c5']
    : ['#504bc5', '#097963', '#bf5318', '#b42e80', '#006db4', '#956600', '#4b7a17', '#8141ae', '#c82e45', '#067b8b', '#875037', '#59637e']
  const ink = (i: number) => palette[i % palette.length]!
  const title = chart.title || chart.type[0]!.toUpperCase() + chart.type.slice(1) + ' chart'
  const plot = chart.type === 'pie' ? pie(chart, ink) : cartesian(chart, ink)
  const rows = chartRows(chart).map((row) => `<tr><th scope="row">${escape(row.x)}</th><td>${escape(row.series)}</td><td>${escape(row.y)}</td></tr>`).join('')
  const table = `<div class="scroll"><table><caption>Data table</caption><thead><tr><th scope="col">${escape(chart.xLabel)}</th><th scope="col">Series</th><th scope="col">${escape(chart.yLabel)}</th></tr></thead><tbody>${rows}</tbody></table></div>`
  return documentPage(`<h1>${escape(title)}</h1>${plot}${table}`, colors)
}

export function chartPage(config: string, colors: Colors): string {
  const result = parseChart(config)
  return result.ok ? renderChart(result.chart, colors) : documentPage(`<p role="alert">${escape(result.message)}</p>`, colors)
}
