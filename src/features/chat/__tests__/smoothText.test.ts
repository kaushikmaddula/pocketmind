import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { cutText, FIRST_PAINT_CHARS, FLUSH_S, MAX_LAG_MS, revealStep, useSmoothText } from '../hooks/useSmoothText'

describe('revealStep', () => {
  it('reveals faster the further it lags behind, and never past the text', () => {
    const far = revealStep(0, 2000, 0.016, true)
    const near = revealStep(1990, 2000, 0.016, true) - 1990
    expect(far).toBeGreaterThan(100)
    expect(near).toBeGreaterThan(0)
    expect(near).toBeLessThan(2)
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

  it('paints the first characters at once, reveals the rest of a burst gradually, then flushes quickly', () => {
    const { result, rerender } = renderHook(({ text, streaming }) => useSmoothText(text, streaming), {
      initialProps: { text: '', streaming: true },
    })
    rerender({ text: reply, streaming: true })
    // same render as the arrival: no warm-up buffer
    expect(result.current.text).toBe(reply.slice(0, FIRST_PAINT_CHARS))
    act(() => vi.advanceTimersByTime(50))
    const partial = result.current.text.length
    expect(partial).toBeGreaterThan(FIRST_PAINT_CHARS)
    expect(partial).toBeLessThan(reply.length)
    expect(result.current.revealing).toBe(true)

    rerender({ text: reply, streaming: false })
    act(() => vi.advanceTimersByTime(FLUSH_S * 1000 + 50))
    expect(result.current).toEqual({ text: reply, revealing: false })
  })

  it('shows a short first chunk whole, in the render it arrives', () => {
    const { result, rerender } = renderHook(({ text, streaming }) => useSmoothText(text, streaming), {
      initialProps: { text: '', streaming: true },
    })
    rerender({ text: 'Sure', streaming: true })
    expect(result.current.text).toBe('Sure')
  })

  it('never trails the arrived text by more than MAX_LAG_MS, however big the burst', () => {
    const burst = 'word '.repeat(2000)
    const { result, rerender } = renderHook(({ text, streaming }) => useSmoothText(text, streaming), {
      initialProps: { text: '', streaming: true },
    })
    rerender({ text: 'Hi', streaming: true })
    rerender({ text: burst, streaming: true })
    act(() => vi.advanceTimersByTime(MAX_LAG_MS / 2))
    expect(result.current.text.length).toBeLessThan(burst.length)
    act(() => vi.advanceTimersByTime(MAX_LAG_MS / 2 + 40))
    expect(result.current.text).toBe(burst)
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
