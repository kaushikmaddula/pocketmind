import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { Markdown } from '../components/Markdown'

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

  it('renders math with KaTeX, including \\( \\) delimiters', () => {
    const el = renderMd('Inline \\(x^2\\) and $$\ny = mx + b\n$$')
    expect(el.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2)
  })
})
