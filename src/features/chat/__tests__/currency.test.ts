import { describe, expect, it } from 'vitest'
import { escapeCurrency } from '../markdownBlocks'

describe('escapeCurrency', () => {
  it('escapes dollar amounts', () => {
    expect(escapeCurrency('It costs $1.10 and the total is $1.20')).toBe('It costs \\$1.10 and the total is \\$1.20')
  })

  it('keeps inline and display math', () => {
    expect(escapeCurrency('Energy: $E=mc^2$')).toBe('Energy: $E=mc^2$')
    expect(escapeCurrency('$$\n2x + 1\n$$')).toBe('$$\n2x + 1\n$$')
    expect(escapeCurrency('$$2x$$')).toBe('$$2x$$')
  })

  it('leaves code and already-escaped dollars alone', () => {
    expect(escapeCurrency('run `echo $1` now')).toBe('run `echo $1` now')
    expect(escapeCurrency('```sh\necho $1\n```')).toBe('```sh\necho $1\n```')
    expect(escapeCurrency('price \\$5')).toBe('price \\$5')
  })
})
