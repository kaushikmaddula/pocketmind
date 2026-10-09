import { useSyncExternalStore } from 'react'

/*
 * iOS doesn't resize the layout viewport when the keyboard opens — it pans the visual viewport instead,
 * which slides position:fixed shells out of view and leaves blank space below them. We mirror the visual
 * viewport into CSS variables (--vvh height, --vvt offset) so every shell can pin itself to exactly the
 * visible area, and flag the keyboard on <html data-keyboard> so bottom safe-area padding collapses.
 * Android (interactive-widget=resizes-content) resizes for real; the same variables simply track it.
 */

let keyboardOpen = false
const listeners = new Set<() => void>()

function setKeyboard(open: boolean) {
  if (open === keyboardOpen) return
  keyboardOpen = open
  for (const listener of listeners) listener()
}

let installed = false

export function installViewportSync(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  const root = document.documentElement
  const vv = window.visualViewport
  if (!vv) return

  let frame = 0
  const update = () => {
    frame = 0
    // pinch-zoom also shrinks the visual viewport; keep the last layout instead of chasing the zoom
    if (vv.scale > 1.01) return
    const height = Math.round(vv.height)
    const offset = Math.max(0, Math.round(vv.offsetTop))
    const open = root.clientHeight - height > 120
    root.style.setProperty('--vvh', `${height}px`)
    root.style.setProperty('--vvt', `${offset}px`)
    root.dataset.keyboard = open ? 'open' : 'closed'
    setKeyboard(open)
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update)
  }
  // iOS reports the final size late after the keyboard animates away; re-check a few times.
  const settle = () => {
    schedule()
    setTimeout(schedule, 120)
    setTimeout(schedule, 350)
  }

  vv.addEventListener('resize', schedule)
  vv.addEventListener('scroll', schedule)
  window.addEventListener('resize', schedule)
  window.addEventListener('orientationchange', settle)
  document.addEventListener('focusin', settle)
  document.addEventListener('focusout', settle)
  // the document itself never scrolls; undo any pan iOS applies to the layout viewport
  window.addEventListener('scroll', () => {
    if (window.scrollY !== 0) window.scrollTo(0, 0)
  })
  update()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** true while the on-screen keyboard is open */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(subscribe, () => keyboardOpen, () => false)
}
