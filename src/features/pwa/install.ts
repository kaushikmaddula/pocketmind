import { useCallback, useSyncExternalStore } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface InstallState {
  event: BeforeInstallPromptEvent | null
  installed: boolean
}

let state: InstallState = { event: null, installed: false }
const listeners = new Set<() => void>()

function setState(patch: Partial<InstallState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

// Registered at import time: the event usually fires before lazy screens mount.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    setState({ event: e as BeforeInstallPromptEvent })
  })
  window.addEventListener('appinstalled', () => setState({ event: null, installed: true }))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const getSnapshot = () => state

export function isStandalone(win: Window = window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true || !!win.matchMedia?.('(display-mode: standalone)').matches
}

export function isIOS(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): boolean {
  if (/iPhone|iPad|iPod/i.test(nav.userAgent)) return true
  // iPadOS reports a desktop Mac user agent
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1
}

export function useInstallPrompt() {
  const { event, installed } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!event) return 'unavailable'
    await event.prompt()
    const { outcome } = await event.userChoice
    setState({ event: null, installed: outcome === 'accepted' })
    return outcome
  }, [event])
  return { canPrompt: !!event, installed, promptInstall }
}
