import { describe, expect, it } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { Markdown } from '../components/Markdown'
import { isMathSettled } from '../math'

function renderMd(text: string) {
  return render(<Markdown text={text} />).container
}

describe('Markdown', () => {
  it('never renders raw HTML', () => {
    const el = renderMd('Hello <img src=x onerror="alert(1)"> <script>alert(1)</script>')
    expect(el.querySelector('img')).toBeNull()
    expect(el.querySelector('script')).toBeNull()
    expect(el.textContent).toContain('<script>')
  })

  it('opens links in a new tab without opener', () => {
    const a = renderMd('[site](https://example.com)').querySelector('a')!
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('renders markdown images as a chip instead of loading them', () => {
    const el = renderMd('![a cat](https://example.com/cat.png)')
    expect(el.querySelector('img')).toBeNull()
    expect(el.querySelector('.md-img-chip')?.textContent).toBe('a cat')
  })

  it('renders code blocks with a language label and highlighting', () => {
    const el = renderMd('```js\nconst a = 1\n```')
    expect(el.querySelector('.md-code-header')?.textContent).toContain('js')
    expect(el.querySelector('pre code .hljs-keyword')?.textContent).toBe('const')
  })

  it('wraps tables for horizontal scroll and supports <br> in cells', () => {
    const el = renderMd('| a | b |\n|---|---|\n| 1<br>2 | 3 |')
    expect(el.querySelector('.md-table > table')).not.toBeNull()
    expect(el.querySelector('td br')).not.toBeNull()
  })

  it('loads extra code grammars on demand, by alias too', async () => {
    const el = renderMd('```rs\nfn main() {}\n```')
    expect(el.querySelector('.md-code-header')?.textContent).toContain('rs')
    await waitFor(() => expect(el.querySelector('pre code .hljs-keyword')?.textContent).toBe('fn'))
  })

  it('leaves code in unknown languages plain', () => {
    const el = renderMd('```klingon\nqapla\n```')
    expect(el.querySelector('pre code')?.textContent).toBe('qapla\n')
  })

  it('does not load KaTeX for replies without math (prices, shell variables)', async () => {
    renderMd('It costs $5 to $10.\n\n```bash\necho $HOME\n```')
    await new Promise((r) => setTimeout(r, 20))
    expect(isMathSettled()).toBe(false)
  })

  it('renders math with KaTeX, including \\( \\) delimiters', async () => {
    const el = renderMd('Inline \\(x^2\\) and $$\ny = mx + b\n$$')
    // until KaTeX has loaded, math shows as its source rather than as code
    expect(el.querySelector('.md-code')).toBeNull()
    await waitFor(() => expect(el.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2))
  })
})
