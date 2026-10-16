/**
 * Turns artifacts into something the viewer can show: CSV → Markdown table, mermaid/chart/svg → a small
 * HTML page (libraries from jsDelivr, pinned versions), JSON → pretty text. Pure, so it's unit-tested.
 */

/** RFC 4180-ish CSV parser: quotes, escaped quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''))
}

export function csvToMarkdown(text: string, maxRows = 500): string {
  const rows = parseCsv(text)
  if (!rows.length) return '_Empty table_'
  const width = Math.max(...rows.map((r) => r.length))
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => esc(r[i] ?? '')).join(' | ')} |`
  const [head, ...body] = rows
  const out = [line(head!), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...body.slice(0, maxRows).map(line)]
  if (body.length > maxRows) out.push('', `_…and ${body.length - maxRows} more rows_`)
  return out.join('\n')
}

export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

interface PageColors {
  bg: string
  text: string
  dark: boolean
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function shell(body: string, colors: PageColors, head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=4">${head}<style>html,body{margin:0;background:${colors.bg};color:${colors.text};font-family:-apple-system,system-ui,sans-serif}body{padding:16px;box-sizing:border-box}.err{color:#e5484d;font-size:14px;white-space:pre-wrap}</style></head><body>${body}</body></html>`
}

export function mermaidPage(source: string, colors: PageColors): string {
  return shell(
    `<pre class="mermaid">${esc(source)}</pre><div id="e" class="err"></div><script src="https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js"></script><script>try{mermaid.initialize({startOnLoad:true,theme:${colors.dark ? '"dark"' : '"default"'},securityLevel:"strict"})}catch(e){document.getElementById("e").textContent="Couldn't draw the diagram: "+e.message}</script>`,
    colors,
  )
}

/** Chart artifacts carry a Chart.js config as JSON ({ type, data, options }). */
export function chartPage(config: string, colors: PageColors): string {
  return shell(
    `<canvas id="c"></canvas><div id="e" class="err"></div><script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script><script>try{Chart.defaults.color=${JSON.stringify(colors.text)};Chart.defaults.borderColor=${JSON.stringify(colors.dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)')};var cfg=${JSON.stringify(config).replace(/</g, '\\u003c')};new Chart(document.getElementById("c"),JSON.parse(cfg))}catch(e){document.getElementById("e").textContent="Couldn't draw the chart: "+e.message}</script>`,
    colors,
  )
}

export function svgPage(svg: string, colors: PageColors): string {
  // the SVG is shown as an image, so scripts inside it never run
  return shell(`<img alt="" style="max-width:100%;height:auto" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}">`, colors)
}
