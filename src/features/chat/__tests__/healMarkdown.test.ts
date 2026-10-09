import { describe, expect, it } from 'vitest'
import { healPartialMarkdown } from '../healMarkdown'

describe('healPartialMarkdown', () => {
  it('closes emphasis cut off mid-word', () => {
    expect(healPartialMarkdown('3. **Rev')).toBe('3. **Rev**')
    expect(healPartialMarkdown('a ~~strike')).toBe('a ~~strike~~')
  })

  it('drops a dangling delimiter with nothing after it', () => {
    expect(healPartialMarkdown('Hello **')).toBe('Hello')
  })

  it('closes or drops unfinished inline code', () => {
    expect(healPartialMarkdown('use `code')).toBe('use `code`')
    expect(healPartialMarkdown('see `')).toBe('see')
  })

  it('closes unterminated code fences and math blocks', () => {
    expect(healPartialMarkdown('```ts\nconst a = 1')).toBe('```ts\nconst a = 1\n```')
    expect(healPartialMarkdown('$$\nx^2')).toBe('$$\nx^2\n$$')
  })

  it('hides half-written links and images', () => {
    expect(healPartialMarkdown('Read [the docs](https://ex')).toBe('Read the docs')
    expect(healPartialMarkdown('Look ![alt](http')).toBe('Look')
  })

  it('waits for a table row to finish', () => {
    expect(healPartialMarkdown('| a | b |\n| --- | --- |\n| 1 | 2')).toBe('| a | b |\n| --- | --- |')
  })

  it('leaves complete markdown, currency and intraword underscores alone', () => {
    expect(healPartialMarkdown('Hello **world**')).toBe('Hello **world**')
    expect(healPartialMarkdown('It costs $5 and **more')).toBe('It costs $5 and **more**')
    expect(healPartialMarkdown('call snake_case now')).toBe('call snake_case now')
  })

  it('does not touch a paragraph that is already finished', () => {
    expect(healPartialMarkdown('Done **x\n\n')).toBe('Done **x\n\n')
  })
})
