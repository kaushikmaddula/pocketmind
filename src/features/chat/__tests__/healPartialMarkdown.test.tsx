import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { healPartialMarkdown as heal } from '../healMarkdown'
import { Markdown } from '../components/Markdown'

describe('healPartialMarkdown (edge cases)', () => {
  it('leaves complete markdown alone', () => {
    for (const text of [
      '',
      'Hello **world**, _you_ and ~~them~~ with `code`.',
      '[docs](https://example.com) and ![chart](https://example.com/c.png)',
      '```ts\nconst a = 1\n```',
      '$$\nE = mc^2\n$$',
      '| a | b |\n|---|---|\n| 1 | 2 |\n',
      'snake_case, 5*3 = 15, a ~ b, $5 and $x*y$',
      'Escaped \\*star and \\_under',
    ]) {
      expect(heal(text)).toBe(text)
    }
  })

  it('strips dangling trailing runs of every delimiter', () => {
    expect(heal('3. **')).toBe('3.')
    expect(heal('Say *')).toBe('Say')
    expect(heal('Hello _')).toBe('Hello')
    expect(heal('Gone ~~')).toBe('Gone')
    expect(heal('Run ``')).toBe('Run')
  })

  it('closes nested and mixed openers in order', () => {
    expect(heal('An *idea')).toBe('An *idea*')
    expect(heal('An _idea')).toBe('An _idea_')
    expect(heal('**bold and _both')).toBe('**bold and _both_**')
    expect(heal('**Run `npm i')).toBe('**Run `npm i`**')
    expect(heal('**done ')).toBe('**done**')
  })

  it('completes a half-typed closer instead of adding another', () => {
    expect(heal('**bold*')).toBe('**bold**')
    expect(heal('~~gone~')).toBe('~~gone~~')
  })

  it('ignores markers inside code, math, words and escapes', () => {
    expect(heal('Use `a*b` and 2 * 3')).toBe('Use `a*b` and 2 * 3')
    expect(heal('Use `**`')).toBe('Use `**`')
    expect(heal('Area $a*b')).toBe('Area $a*b')
    expect(heal('5*3 is')).toBe('5*3 is')
    expect(heal('\\*not')).toBe('\\*not')
  })

  it('heals the last line of the open paragraph only', () => {
    expect(heal('**open\n\nNext')).toBe('**open\n\nNext')
    expect(heal('**open\n')).toBe('**open**\n')
  })

  it('never edits fenced code and drops a half-typed closing fence', () => {
    expect(heal('```ts\nconst a = 1\n')).toBe('```ts\nconst a = 1\n```')
    expect(heal('```ts\nconst a = 1\n``')).toBe('```ts\nconst a = 1\n```')
    expect(heal('```\n**x `y')).toBe('```\n**x `y\n```')
    expect(heal('Intro\n\n```py')).toBe('Intro\n\n```py\n```')
    expect(heal('  ~~~\ncode')).toBe('  ~~~\ncode\n  ~~~')
    expect(heal('$$\nE = mc^2\n$')).toBe('$$\nE = mc^2\n$$')
  })

  it('handles partial links, images and plain brackets', () => {
    expect(heal('See [the docs](')).toBe('See the docs')
    expect(heal('See [the do')).toBe('See the do')
    expect(heal('See [**the do')).toBe('See **the do**')
    expect(heal('Chart: ![sal')).toBe('Chart:')
    expect(heal('[a](b) then [c](d')).toBe('[a](b) then c')
    expect(heal('arr[0')).toBe('arr[0')
    expect(heal('Use `x[0`')).toBe('Use `x[0`')
  })

  it('shows a table header only once its separator row is complete', () => {
    expect(heal('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('| a | b |\n|---|---|')
    expect(heal('Intro\n\n| a | b |\n|--')).toBe('Intro\n')
    expect(heal('Intro\n\n| a | b |\n')).toBe('Intro\n\n')
  })

  it('keeps a lone dash under a line from flashing a setext heading', () => {
    expect(heal('Steps:\n-')).toBe('Steps:')
    expect(heal('Steps:\n- one')).toBe('Steps:\n- one')
  })

  it('renders the healed tail as formatting, not raw syntax', () => {
    const el = render(<Markdown text={heal('3. **Review** the *res')} />).container
    expect(el.querySelector('strong')?.textContent).toBe('Review')
    expect(el.querySelector('em')?.textContent).toBe('res')
    expect(el.textContent).not.toContain('*')
  })
})
