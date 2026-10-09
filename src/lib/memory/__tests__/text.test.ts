import { describe, expect, it } from 'vitest'
import { isDuplicateOf, looksSecret, MAX_MEMORY_CHARS, memoryKey, normalizeMemoryText } from '../text'

describe('normalizeMemoryText', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeMemoryText('  Lives \n in\t Pune  ')).toBe('Lives in Pune')
  })

  it('caps at 280 characters', () => {
    const out = normalizeMemoryText('word '.repeat(100))
    expect(out.length).toBeLessThanOrEqual(MAX_MEMORY_CHARS)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('duplicate detection', () => {
  it('ignores case, punctuation and a leading "User"', () => {
    expect(memoryKey('Lives in Pune.')).toBe(memoryKey('lives in pune'))
    expect(memoryKey("User's name is Sam")).toBe(memoryKey('Name is Sam!'))
    expect(memoryKey('The user lives in Pune')).toBe(memoryKey('Lives in Pune'))
    expect(memoryKey('Lives in Pune')).not.toBe(memoryKey('Lives in Mumbai'))
  })

  it('keeps non-Latin text intact', () => {
    expect(memoryKey('पुणे में रहते हैं')).not.toBe(memoryKey('पुणे में रहते हैं क्या'))
    expect(memoryKey('पुणे में रहते हैं।')).toBe(memoryKey('पुणे में रहते हैं'))
  })

  it('isDuplicateOf compares against a list', () => {
    expect(isDuplicateOf('prefers typescript!', ['Prefers TypeScript', 'Vegetarian'])).toBe(true)
    expect(isDuplicateOf('Prefers Python', ['Prefers TypeScript'])).toBe(false)
  })
})

describe('looksSecret', () => {
  it.each([
    'API key is sk-or-v1-abcdef1234567890',
    'Uses key xai-ABCDEFGH12345678',
    'sk-proj-abc123def456ghi789',
    'Card 4111 1111 1111 1111',
    'Aadhaar 1234-5678-9012',
    'Phone 9876543210',
    'Password is hunter2',
    'pin: 4821',
    'ghp_abcdefghijklmnop1234',
    'token AbCdEfGh1234IjKlMnOp5678QrSt',
  ])('flags %s', (text) => {
    expect(looksSecret(text)).toBe(true)
  })

  it.each([
    'Lives in Pune',
    'Uses a password manager',
    'Born in 1990',
    'Prefers TypeScript over Python',
    'Has 2 kids aged 5 and 7',
    'Works at a startup since 2021-04',
    'Vegetarian, allergic to peanuts',
  ])('allows %s', (text) => {
    expect(looksSecret(text)).toBe(false)
  })
})
