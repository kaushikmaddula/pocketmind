import { dark } from '@/theme/colors'
import { highlight } from '../highlight'
import { parseMarkdown, tokensText } from '../parse'
import { texToUnicode } from '../tex'

describe('parseMarkdown', () => {
  it('lexes GFM blocks', () => {
    const types = parseMarkdown('# Hi\n\nSome **bold** text.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1\n```\n\n- [x] done\n- todo').map((t) => t.type)
    expect(types.filter((t) => t !== 'space')).toEqual(['heading', 'paragraph', 'table', 'code', 'list'])
  })

  it('finds display and inline math but leaves currency alone', () => {
    const blocks = parseMarkdown('Cost is $5 and $10.\n\n$$E = mc^2$$\n\nInline $x^2$ here.')
    const math = blocks.find((t) => t.type === 'math')
    expect(math && 'text' in math ? math.text : '').toBe('E = mc^2')
    const para = blocks.filter((t) => t.type === 'paragraph')
    const firstInline = (para[0] as { tokens: { type: string }[] }).tokens.map((t) => t.type)
    expect(firstInline).not.toContain('inlineMath')
    expect(tokensText((para[0] as unknown as { tokens: never[] }).tokens)).toBe('Cost is $5 and $10.')
    const secondInline = (para[1] as { tokens: { type: string; text?: string }[] }).tokens
    expect(secondInline.find((t) => t.type === 'inlineMath')?.text).toBe('x^2')
  })

  it('converts \\( \\) and \\[ \\] delimiters', () => {
    expect(parseMarkdown('\\[a+b\\]').some((t) => t.type === 'math')).toBe(true)
  })

  it('heals an unclosed fence while streaming', () => {
    const tokens = parseMarkdown('Here:\n\n```js\nconsole.log(1)', true)
    expect(tokens.find((t) => t.type === 'code')).toBeTruthy()
  })
})

describe('highlight', () => {
  it('colours keywords and strings', () => {
    const spans = highlight("const s = 'hi'", 'ts', dark.hl)
    expect(spans.map((s) => s.text).join('')).toBe("const s = 'hi'")
    expect(spans.find((s) => s.text === 'const')?.color).toBe(dark.hl.keyword)
    expect(spans.find((s) => s.text.includes("'hi'"))?.color).toBe(dark.hl.string)
  })

  it('leaves unknown languages plain', () => {
    expect(highlight('foo bar', 'klingon', dark.hl)).toEqual([{ text: 'foo bar' }])
    expect(highlight('foo', undefined, dark.hl)).toEqual([{ text: 'foo' }])
  })
})

describe('texToUnicode', () => {
  it('renders common inline maths readably', () => {
    expect(texToUnicode('x^2 + y_1')).toBe('x² + y₁')
    expect(texToUnicode('\\alpha \\times \\beta')).toBe('α × β')
    expect(texToUnicode('\\frac{a}{b}')).toBe('a⁄b')
    expect(texToUnicode('\\sqrt{x+1}')).toBe('√(x+1)')
    expect(texToUnicode('P = 8{,}00{,}000')).toBe('P = 8,00,000')
    expect(texToUnicode('e^{i\\pi}')).toBe('e^(iπ)')
  })
})
