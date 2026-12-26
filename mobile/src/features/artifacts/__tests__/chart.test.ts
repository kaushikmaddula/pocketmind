import { chartPage, chartRows, parseChart } from '../render'

const colors = { bg: '#101116', text: '#f3f4fa', dark: true }
const series = [{ name: 'Sales', data: [{ x: 'Jan', y: 120 }, { x: 'Feb', y: 240 }] }]
const brain = { title: 'Monthly sales', x: { label: 'Month' }, y: { label: 'Total', unit: '₹' }, series }
const legacy = {
  options: { plugins: { title: { text: 'Monthly sales' } }, scales: { x: { title: { text: 'Month' } }, y: { title: { text: 'Total (₹)' } } } },
  data: { labels: ['Jan', 'Feb'], datasets: [{ label: 'Sales', data: [120, 240] }] },
}
const render = (data: unknown) => chartPage(JSON.stringify(data), colors)

describe('offline chart documents', () => {
  it.each([
    ['bar', '<rect '], ['line', 'stroke-linejoin="round"'], ['area', 'fill-opacity=".20"'],
    ['scatter', '<circle '], ['pie', 'A104 104'],
  ])('renders %s with the same accessible table for both saved formats', (type, shape) => {
    const page = render({ type, ...brain })
    expect(page).toEqual(render({ type, ...legacy }))
    expect(page).toContain(shape)
    expect(page).toContain('<h1>Monthly sales</h1>')
    expect(page).toContain('role="img"')
    expect(page).toContain('<caption>Data table</caption>')
    expect(page).toContain('<th scope="col">Month</th>')
    expect(page).toContain('<th scope="col">Total (₹)</th>')
    expect(page).toContain('<th scope="row">Jan</th><td>Sales</td><td>120</td>')
    expect(page).toContain("default-src 'none'")
    expect(page).not.toMatch(/<script|<iframe|<canvas|https?:|NaN|Infinity|undefined/i)
  })

  it('aligns category slots across sparse and reordered series and preserves all point values', () => {
    const parsed = parseChart(JSON.stringify({ series: [...series, { name: 'Refunds', data: [['Feb', '-5'], ['Jan', 0], ['Jan', 3]] }] }))
    if (!parsed.ok) throw new Error(parsed.message)
    expect(parsed.chart.type).toBe('bar')
    expect(parsed.chart.categories).toEqual(['Jan', 'Feb', 'Jan'])
    expect(parsed.chart.series[1]?.points.map((p) => p.slot)).toEqual([1, 0, 2])
    expect(chartRows(parsed.chart).slice(-3).map((r) => r.y)).toEqual(['-5', '0', '3'])
  })

  it('uses numeric spacing for scatter coordinates and never connects across a null', () => {
    const page = render({ type: 'scatter', data: { datasets: [{ data: [{ x: 0, y: 3 }, { x: 1, y: 0 }, { x: 10, y: -3 }] }] } })
    const xs = Array.from(page.matchAll(/<circle cx="([\d.]+)"/g), (m) => Number(m[1]))
    expect(xs).toHaveLength(3)
    expect((xs[1]! - xs[0]!) / (xs[2]! - xs[0]!)).toBeCloseTo(0.1)
    const line = render({ type: 'line', data: { datasets: [{ data: [1, null, 2] }] } })
    expect(line).toContain('No data')
    expect(line).not.toContain('stroke-linejoin="round"')
  })

  it('handles all zeroes, negative series, single-point domains and a single full pie slice', () => {
    for (const type of ['bar', 'line', 'area', 'scatter']) {
      for (const data of [[0], [-7, -9, 0], [0, 0, 0], [1e95, -1e95]]) {
        const page = render({ type, data: { datasets: [{ data }] } })
        expect(page).toContain('<svg')
        expect(page).not.toMatch(/NaN|Infinity|undefined/)
      }
    }
    expect(render({ type: 'pie', data: { datasets: [{ data: [0, 5, 0] }] } })).toContain('<circle cx="110"')
  })

  it.each([
    '{bad', 'null', '[]', '{"type":"bar","series":[]}', '{"series":[null]}', '{"series":[{"data":[null]}]}',
    '{"series":[{"data":[{"x":"Jan"}]}]}', '{"series":[{"data":[1e999]}]}',
    '{"series":[{"data":[true]}]}', '{"type":"pie","series":[{"data":[-1,2]}]}',
    '{"type":"pie","series":[{"data":[0]}]}', '{"type":"html","series":[{"data":[1]}]}',
    JSON.stringify({ series: [{ data: Array(2001).fill(1) }] }),
  ])('shows a safe error on invalid input %#', (config) => {
    expect(parseChart(config).ok).toBe(false)
    const html = chartPage(config, colors)
    expect(html).toContain('role="alert"')
    expect(html).not.toMatch(/<svg|<script/)
  })

  it('keeps input in escaped text nodes and ignores untrusted style, URL, plugin and event-handler options', () => {
    const bad = '</text><script>alert(1)</script><img src="https://bad.example/">'
    const page = chartPage(JSON.stringify({
      type: 'line', title: bad, x: { label: bad },
      data: { labels: [bad, 'Ok'], datasets: [{ label: bad, borderColor: 'url(https://remote.test)', data: [1, 2] }] },
      plugins: [{ beforeDraw: '<iframe src="bad">' }],
    }), { ...colors, text: '</style><script>bad()</script>' })
    expect(page).toContain('&lt;script&gt;')
    expect(page).not.toMatch(/<script|<img|<iframe|remote\.test|beforeDraw/)
  })
})
