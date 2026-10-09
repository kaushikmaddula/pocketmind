import { describe, expect, it } from 'vitest'
import { cleanTitle, fallbackTitle } from '../title'

describe('cleanTitle', () => {
  it.each([
    ['"Trip Planning for Goa."', 'Trip Planning for Goa'],
    ['Title: **Learning Rust** 🚀', 'Learning Rust'],
    ['“Quick Question”', 'Quick Question'],
    ["Mom's Birthday Gift Ideas!", "Mom's Birthday Gift Ideas"],
    ['One two three four five six seven eight', 'One two three four five six'],
    ['Weekend Plans\nSecond line here', 'Weekend Plans'],
    ['<think>Let me think about it</think>\nBudget Tips', 'Budget Tips'],
    ['# Fixing React Hooks…', 'Fixing React Hooks'],
    ['<title>Sourdough Starter Help</title>', 'Sourdough Starter Help'],
    ['🎉🎉', null],
    ['   \n  ', null],
  ])('%s → %s', (raw, expected) => {
    expect(cleanTitle(raw)).toBe(expected)
  })
})

describe('fallbackTitle', () => {
  it('keeps short messages as-is', () => {
    expect(fallbackTitle('  How do  I boil an egg?  ')).toBe('How do I boil an egg?')
  })

  it('cuts long messages at a word boundary', () => {
    const title = fallbackTitle('Can you help me plan a two week trip across Japan in spring?')!
    expect(title).toBe('Can you help me plan a two week trip…')
    expect(title.length).toBeLessThanOrEqual(41)
  })

  it('returns null for empty text', () => {
    expect(fallbackTitle('   ')).toBeNull()
  })
})
