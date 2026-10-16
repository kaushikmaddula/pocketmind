import { chartPage, csvToMarkdown, mermaidPage, parseCsv, prettyJson, svgPage } from '../render'

const colors = { bg: '#212121', text: '#ececec', dark: true }

describe('artifact rendering', () => {
  it('parses CSV with quotes, commas and newlines', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\r\n"multi\nline",2\n\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['multi\nline', '2'],
    ])
  })

  it('turns CSV into a Markdown table, padding short rows and escaping pipes', () => {
    expect(csvToMarkdown('Model,Price\niPhone|17,79900\nPixel')).toBe('| Model | Price |\n| --- | --- |\n| iPhone\\|17 | 79900 |\n| Pixel |  |')
    expect(csvToMarkdown('')).toBe('_Empty table_')
    expect(csvToMarkdown('h\n1\n2\n3', 2)).toContain('…and 1 more rows')
  })

  it('pretty-prints JSON and leaves invalid JSON alone', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}')
    expect(prettyJson('{oops')).toBe('{oops')
  })

  it('escapes mermaid source and embeds chart config safely', () => {
    expect(mermaidPage('A-->B<script>', colors)).toContain('A--&gt;B&lt;script&gt;')
    const page = chartPage('{"type":"bar","data":{"labels":["</script>"]}}', colors)
    // only the two real closing tags; the one inside the config is escaped
    expect(page.split('</script>').length - 1).toBe(2)
    expect(svgPage('<svg onload="x()"></svg>', colors)).toContain('data:image/svg+xml')
  })
})
