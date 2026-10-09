import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { cutText, FLUSH_S, revealStep, useSmoothText } from '../hooks/useSmoothText'

describe('revealStep', () => {
  it('reveals faster the further it lags behind, and never past the text', () => {
    const far = revealStep(0, 2000, 0.016, true)
    const near = revealStep(1990, 2000, 0.016, true) - 1990
    expect(far).toBeGreaterThan(100)
    expect(near).toBeGreaterThan(0)
    expect(near).toBeLessThan(1)
    expect(revealStep(5, 10, 10, true)).toBe(10)
    expect(revealStep(10, 10, 0.016, true)).toBe(10)
  })

  it('finishes the backlog within the flush window once the stream ends', () => {
    const total = 5000
    let shown = 1000
    const flushCps = (total - shown) / FLUSH_S
    let frames = 0
    while (shown < total) {
      shown = revealStep(shown, total, 1 / 60, false, flushCps)
      frames++
    }
    expect(frames).toBeLessThanOrEqual(Math.ceil(FLUSH_S * 60) + 1)
  })
})

describe('cutText', () => {
  it('never splits a surrogate pair', () => {
    expect(cutText('a😀b', 2)).toBe('a😀')
    expect(cutText('abc', 2)).toBe('ab')
    expect(cutText('abc', 9)).toBe('abc')
  })
})

describe('useSmoothText', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const reply = 'Here is a fairly long streamed reply that arrives in one burst from the network.'

  it('shows settled text as is', () => {
    const { result } = renderHook(() => useSmoothText(reply, false))
    expect(result.current).toEqual({ text: reply, revealing: false })
  })

  it('reveals a burst gradually while streaming, then flushes the rest quickly', () => {
    const { result, rerender } = renderHook(({ text, streaming }) => useSmoothText(text, streaming), {
      initialProps: { text: '', streaming: true },
    })
    rerender({ text: reply, streaming: true })
    expect(result.current.text).toBe('')
    act(() => vi.advanceTimersByTime(50))
    const partial = result.current.text.length
    expect(partial).toBeGreaterThan(0)
    expect(partial).toBeLessThan(reply.length)
    expect(result.current.revealing).toBe(true)

    rerender({ text: reply, streaming: false })
    act(() => vi.advanceTimersByTime(FLUSH_S * 1000 + 50))
    expect(result.current).toEqual({ text: reply, revealing: false })
  })

  it('does not re-reveal text that was already there when a stream resumes', () => {
    const { result, rerender } = renderHook(({ text, streaming }) => useSmoothText(text, streaming), {
      initialProps: { text: 'Already here.', streaming: false },
    })
    rerender({ text: 'Already here.', streaming: true })
    expect(result.current.text).toBe('Already here.')
    rerender({ text: 'Already here. And more', streaming: true })
    expect(result.current.text).toBe('Already here.')
  })
})
