import { describe, expect, it } from 'vitest'
import { autoGrow } from '../textarea'

describe('autoGrow', () => {
  it('drops the inline height when the value is cleared, so the box returns to one row', () => {
    const el = document.createElement('textarea')
    el.rows = 1
    el.style.height = '208px'
    el.style.overflowY = 'auto'
    autoGrow(el, 208)
    expect(el.style.height).toBe('')
    expect(el.style.overflowY).toBe('hidden')
  })

  it('sizes to the content (capped) when there is text', () => {
    const el = document.createElement('textarea')
    el.value = 'hello'
    Object.defineProperty(el, 'scrollHeight', { get: () => 500 })
    autoGrow(el, 208)
    expect(el.style.height).toBe('208px')
    expect(el.style.overflowY).toBe('auto')
  })
})
