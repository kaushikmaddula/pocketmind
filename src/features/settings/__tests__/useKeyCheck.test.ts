import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { KeyValidation } from '@/lib/providers'

const providers = vi.hoisted(() => ({
  validateKey: vi.fn<(provider: string, key: string) => Promise<KeyValidation>>(),
}))
vi.mock('@/lib/providers', () => providers)

const { formatCredits, useKeyCheck } = await import('../useKeyCheck')

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('useKeyCheck', () => {
  beforeEach(() => providers.validateKey.mockReset())

  it('reports valid keys with credits and skips re-checking the same key', async () => {
    providers.validateKey.mockResolvedValue({ ok: true, creditsUsd: 4.2 })
    const { result } = renderHook(() => useKeyCheck('openrouter'))

    await act(() => result.current.check('  sk-or-1  '))
    expect(result.current.status).toEqual({ state: 'valid', key: 'sk-or-1', creditsUsd: 4.2 })
    await act(() => result.current.check('sk-or-1'))
    expect(providers.validateKey).toHaveBeenCalledTimes(1)
    await act(() => result.current.check('sk-or-1', { force: true }))
    expect(providers.validateKey).toHaveBeenCalledTimes(2)
  })

  it('ignores a stale response after the key was edited', async () => {
    const first = deferred<KeyValidation>()
    providers.validateKey.mockReturnValueOnce(first.promise)
    const { result } = renderHook(() => useKeyCheck('openai'))

    let pending!: Promise<unknown>
    act(() => {
      pending = result.current.check('sk-old')
    })
    expect(result.current.status).toEqual({ state: 'checking', key: 'sk-old' })
    act(() => result.current.onEdit('sk-old-edited'))
    expect(result.current.status).toEqual({ state: 'idle' })

    await act(async () => {
      first.resolve({ ok: true })
      await pending
    })
    expect(result.current.status).toEqual({ state: 'idle' })
  })

  it('reports errors and never throws', async () => {
    providers.validateKey.mockResolvedValueOnce({ ok: false, error: 'Invalid key', code: 'invalid_key' })
    providers.validateKey.mockRejectedValueOnce(new Error('boom'))
    const { result } = renderHook(() => useKeyCheck('xai'))

    await act(() => result.current.check('xai-bad'))
    expect(result.current.status).toEqual({ state: 'invalid', key: 'xai-bad', error: 'Invalid key' })
    await act(() => result.current.check('xai-other'))
    expect(result.current.status.state).toBe('invalid')
  })
})

describe('formatCredits', () => {
  it('formats balances, clamping negatives', () => {
    expect(formatCredits(4.2)).toBe('$4.20')
    expect(formatCredits(0.004)).toBe('<$0.01')
    expect(formatCredits(-1)).toBe('$0.00')
  })
})
