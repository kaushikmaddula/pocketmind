import { describe, expect, it } from 'vitest'
import { firstGrapheme, pickEmoji } from '../emoji'

describe('emoji helpers', () => {
  it('treats ZWJ sequences and flags as one character', () => {
    expect(firstGrapheme('🧑‍💻 hi')).toBe('🧑‍💻')
    expect(firstGrapheme('🇮🇳🇯🇵')).toBe('🇮🇳')
    expect(firstGrapheme('  ')).toBe('')
  })

  it('keeps the newly typed emoji in a single-emoji field', () => {
    expect(pickEmoji('🤖🎓', '🤖')).toBe('🎓')
    expect(pickEmoji('🎓🤖', '🤖')).toBe('🎓')
    expect(pickEmoji('🤖', '🤖')).toBe('🤖')
    expect(pickEmoji('', '🤖')).toBe('')
    expect(pickEmoji('A', '🤖')).toBe('A')
  })
})
