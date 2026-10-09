import { describe, expect, it } from 'vitest'
import { normalizeMath, splitMarkdownBlocks } from '../markdownBlocks'

describe('splitMarkdownBlocks', () => {
  it('splits at blank lines before unindented blocks and round-trips', () => {
    const text = '# Title\n\nPara one\nline two\n\n- a\n- b\n\nEnd'
    const blocks = splitMarkdownBlocks(text)
    expect(blocks).toEqual(['# Title\n', 'Para one\nline two\n', '- a\n- b\n', 'End'])
    expect(blocks.join('\n')).toBe(text)
  })

  it('never splits inside code fences or $$ blocks', () => {
    const text = 'Intro\n\n```py\na = 1\n\nb = 2\n```\n\n$$\nx\n\ny\n$$\n\nDone'
    const blocks = splitMarkdownBlocks(text)
    expect(blocks).toEqual(['Intro\n', '```py\na = 1\n\nb = 2\n```\n', '$$\nx\n\ny\n$$\n', 'Done'])
  })

  it('keeps indented continuations with their list item', () => {
    const text = '1. First\n\n   more of first\n\n2. Second'
    expect(splitMarkdownBlocks(text)).toEqual(['1. First\n\n   more of first\n', '2. Second'])
  })

  it('keeps an unclosed fence (mid-stream) in the last block', () => {
    expect(splitMarkdownBlocks('Hi\n\n```js\nconst a = 1\n\n')).toEqual(['Hi\n', '```js\nconst a = 1\n\n'])
  })

  it('does not split when reference definitions exist', () => {
    const text = 'See [docs][1].\n\n[1]: https://example.com'
    expect(splitMarkdownBlocks(text)).toEqual([text])
  })
})

describe('normalizeMath', () => {
  it('converts \\( \\) to inline math', () => {
    expect(normalizeMath('Area is \\( \\pi r^2 \\).')).toBe('Area is $\\pi r^2$.')
  })

  it('converts standalone \\[ \\] to a display block', () => {
    expect(normalizeMath('Formula:\n\\[\nE = mc^2\n\\]\nDone')).toBe('Formula:\n$$\nE = mc^2\n$$\nDone')
    expect(normalizeMath('  \\[ a^2 + b^2 \\]')).toBe('  $$\n  a^2 + b^2\n  $$')
  })

  it('leaves code, citations and plain text alone', () => {
    expect(normalizeMath('Use `\\(x\\)` here')).toBe('Use `\\(x\\)` here')
    expect(normalizeMath('```\n\\[x^2\\]\n```')).toBe('```\n\\[x^2\\]\n```')
    expect(normalizeMath('see \\[1\\]')).toBe('see \\[1\\]')
    expect(normalizeMath('no math here')).toBe('no math here')
  })
})
