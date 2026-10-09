import { describe, expect, it } from 'vitest'
import { adoptNewChat, chatScreenKey } from '../chatStore'

describe('chatScreenKey', () => {
  it('keeps the new-chat key for the chat it creates and gives "/" a fresh one', () => {
    const newKey = chatScreenKey()
    expect(chatScreenKey('c1')).toBe('c1')

    adoptNewChat('c1')
    expect(chatScreenKey('c1')).toBe(newKey)
    expect(chatScreenKey()).not.toBe(newKey)
    expect(chatScreenKey('c2')).toBe('c2')

    const next = chatScreenKey()
    adoptNewChat('c3')
    expect(chatScreenKey('c3')).toBe(next)
    expect(chatScreenKey('c1')).toBe('c1')
  })
})
