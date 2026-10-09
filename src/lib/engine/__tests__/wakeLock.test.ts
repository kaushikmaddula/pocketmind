import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdWakeLock } from '../wakeLock'

function installWakeLock(request: () => Promise<{ release(): Promise<void> }>) {
  Object.defineProperty(navigator, 'wakeLock', { value: { request: vi.fn(request) }, configurable: true })
  return (navigator as unknown as { wakeLock: { request: ReturnType<typeof vi.fn> } }).wakeLock
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'wakeLock')
})

describe('holdWakeLock', () => {
  it('is a no-op where the API is missing', () => {
    const release = holdWakeLock()
    expect(() => release()).not.toThrow()
  })

  it('keeps one screen lock while any reply streams and releases it after the last', async () => {
    const release = vi.fn(async () => undefined)
    const api = installWakeLock(async () => ({ release }))
    const a = holdWakeLock()
    const b = holdWakeLock()
    await vi.waitFor(() => expect(api.request).toHaveBeenCalledWith('screen'))
    expect(api.request).toHaveBeenCalledTimes(1)
    a()
    expect(release).not.toHaveBeenCalled()
    b()
    b()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('swallows a denied request', async () => {
    const api = installWakeLock(async () => {
      throw new DOMException('Not allowed', 'NotAllowedError')
    })
    const release = holdWakeLock()
    await vi.waitFor(() => expect(api.request).toHaveBeenCalled())
    expect(() => release()).not.toThrow()
  })
})
