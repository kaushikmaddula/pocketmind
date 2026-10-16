import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { shouldAutoLock } from '@/lib/lock'
import { useSettings } from '@/lib/settings'
import { LockScreen } from './LockScreen'

/** Wraps the whole app. When a PIN is set, shows a full-screen PIN pad at launch and after auto-lock. */
export function LockGate({ children }: { children: ReactNode }) {
  const settings = useSettings()
  const lock = settings?.lock
  // null until settings load: cover everything so a locked app never flashes its content
  const [locked, setLocked] = useState<boolean | null>(null)
  const overlayRef = useRef<HTMLDivElement>(null)

  if (settings && locked === null) setLocked(!!lock)
  if (settings && !lock && locked) setLocked(false)

  const lockNow = useCallback(() => {
    const focused = document.activeElement as HTMLElement | null
    focused?.blur?.()
    setLocked(true)
  }, [])
  const unlock = useCallback(() => setLocked(false), [])

  useAutoLock(!!lock, lock?.autoLockMinutes ?? 0, lockNow)

  const covered = locked !== false
  useInertOutside(covered, overlayRef)

  useEffect(() => {
    if (locked) overlayRef.current?.focus({ preventScroll: true })
  }, [locked])

  return (
    <>
      <div className="h-full" inert={covered}>
        {children}
      </div>
      {covered &&
        createPortal(
          <div
            ref={overlayRef}
            role={locked ? 'dialog' : undefined}
            aria-modal={locked ? true : undefined}
            aria-label={locked ? 'PocketMind is locked' : undefined}
            tabIndex={-1}
            className="viewport-fixed z-[70] flex flex-col overscroll-contain bg-bg pt-safe pr-safe pb-safe pl-safe outline-none"
          >
            {locked && lock && <LockScreen lock={lock} onUnlock={unlock} />}
          </div>,
          document.body,
        )}
    </>
  )
}

/** Records when the page is hidden; locks on return once `minutes` have passed (0 = as soon as it's hidden). */
function useAutoLock(enabled: boolean, minutes: number, lockNow: () => void) {
  useEffect(() => {
    if (!enabled) return
    let hiddenAt: number | null = null
    const onHide = () => {
      hiddenAt ??= Date.now()
      if (minutes <= 0) lockNow()
    }
    const onShow = () => {
      if (hiddenAt !== null && shouldAutoLock(hiddenAt, Date.now(), minutes)) lockNow()
      hiddenAt = null
    }
    const onVisibility = () => (document.visibilityState === 'hidden' ? onHide() : onShow())
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onHide)
    window.addEventListener('pageshow', onShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('pageshow', onShow)
    }
  }, [enabled, minutes, lockNow])
}

/**
 * Sheets and other portals live outside the children wrapper, so make every other body child inert too.
 * A layout effect so the page is inert in the same frame the lock screen appears, and usable again in the same
 * frame it goes away.
 */
function useInertOutside(active: boolean, keep: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (!active) return
    const touched: Element[] = []
    const apply = () => {
      for (const el of Array.from(document.body.children)) {
        if (el === keep.current || el.hasAttribute('inert') || el instanceof HTMLScriptElement) continue
        el.setAttribute('inert', '')
        touched.push(el)
      }
    }
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(document.body, { childList: true })
    return () => {
      observer.disconnect()
      for (const el of touched) el.removeAttribute('inert')
    }
  }, [active, keep])
}
