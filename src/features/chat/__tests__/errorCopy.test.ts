import { describe, expect, it } from 'vitest'
import { errorCopy, MISSING_KEY_CODE } from '../errorCopy'

describe('errorCopy', () => {
  it('names the provider for key and credit problems and offers Settings', () => {
    expect(errorCopy('invalid_key', 'OpenAI')).toEqual({ text: 'Your OpenAI key was rejected.', openSettings: true })
    expect(errorCopy('insufficient_credits', 'OpenRouter')).toEqual({ text: "You're out of credits on OpenRouter.", openSettings: true })
    expect(errorCopy(MISSING_KEY_CODE, 'xAI (Grok)').openSettings).toBe(true)
  })

  it('has friendly copy for transient and model errors', () => {
    expect(errorCopy('rate_limited', 'OpenAI').text).toBe('Rate limited — wait a moment, then retry.')
    expect(errorCopy('model_unavailable', 'OpenAI').text).toBe("This model isn't available right now. Try another.")
    expect(errorCopy('context_too_long', 'OpenAI').text).toBe(
      'This chat is too long for this model. Start a new chat or choose a model with a larger context.',
    )
    expect(errorCopy('network', 'OpenAI').text).toBe('Network error — check your connection.')
    expect(errorCopy('content_filtered', 'OpenAI').text).toContain('content filter')
    expect(errorCopy('rate_limited', 'OpenAI').openSettings).toBe(false)
  })

  it('falls back to the raw message, then a generic line', () => {
    expect(errorCopy('bad_request', 'OpenAI', 'temperature must be ≤ 2')).toEqual({ text: 'temperature must be ≤ 2', openSettings: false })
    expect(errorCopy(undefined, 'OpenAI', '  ').text).toBe('Something went wrong. Try again.')
  })
})
