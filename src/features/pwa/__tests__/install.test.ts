import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { isIOS, isStandalone, useInstallPrompt } from '../install'

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
}

describe('isIOS', () => {
  it('detects iPhone and iPadOS (desktop UA with touch)', () => {
    expect(isIOS({ userAgent: UA.iphone, maxTouchPoints: 5 })).toBe(true)
    expect(isIOS({ userAgent: UA.ipad, maxTouchPoints: 5 })).toBe(true)
  })

  it('rejects Macs and Android', () => {
    expect(isIOS({ userAgent: UA.ipad, maxTouchPoints: 0 })).toBe(false)
    expect(isIOS({ userAgent: UA.android, maxTouchPoints: 5 })).toBe(false)
  })
})

describe('isStandalone', () => {
  const win = (standalone: boolean | undefined, displayModeStandalone: boolean) =>
    ({ navigator: { standalone }, matchMedia: () => ({ matches: displayModeStandalone }) }) as unknown as Window

  it('checks iOS navigator.standalone and the display-mode media query', () => {
    expect(isStandalone(win(true, false))).toBe(true)
    expect(isStandalone(win(undefined, true))).toBe(true)
    expect(isStandalone(win(undefined, false))).toBe(false)
  })

  it('works without matchMedia', () => {
    expect(isStandalone({ navigator: {} } as unknown as Window)).toBe(false)
  })
})

describe('useInstallPrompt', () => {
  it('captures beforeinstallprompt and prompts once', async () => {
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.canPrompt).toBe(false)

    let prompted = 0
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {
        prompted++
      },
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    })
    act(() => {
      window.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(result.current.canPrompt).toBe(true)

    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.promptInstall()
    })
    expect(outcome).toBe('accepted')
    expect(prompted).toBe(1)
    expect(result.current.canPrompt).toBe(false)
    expect(result.current.installed).toBe(true)
  })
})
