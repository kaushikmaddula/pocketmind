import { useSyncExternalStore } from 'react'

/*
 * iOS doesn't resize the layout viewport when the keyboard opens — it pans the visual viewport instead,
 * which slides position:fixed shells out of view and leaves blank space below them. While an editable
 * is focused we mirror the visual viewport into CSS variables (--vvh height, --vvt offset) so every
 * shell can pin itself to exactly the visible area, and flag the keyboard on <html data-keyboard>
 * so bottom safe-area padding collapses.
 * Android (interactive-widget=resizes-content) resizes for real; the same variables simply track it.
 *
 * The closed state never trusts visualViewport: a stale/short vv.height reading (common on iOS after
 * keyboard dismissal or at cold launch, where the final resize event never fires) used to stick and
 * leave a permanent blank band below the shell. So --vvh/--vvt are only set while an editable is
 * focused and are removed on close — the closed shell is anchored to the layout viewport edges in CSS.
 */

let keyboardOpen = false
const listeners = new Set<() => void>()

function setKeyboard(open: boolean) {
  if (open === keyboardOpen) return
  keyboardOpen = open
  for (const listener of listeners) listener()
}

let installed = false

const isIOS = (): boolean =>
  /\b(iPhone|iPad|iPod)\b/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

const isStandalone = (): boolean =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches

/**
 * iOS 26 Home-Screen apps (with the black-translucent web-app markup) can get a native web-view frame that is
 * short by the status-bar height: the page can't paint the strip below it, and the system fills it (with the
 * launch-time background, see public/boot.js). With black-translucent the frame should equal the screen, so a
 * shortfall in portrait is that bug. It's exposed as --frame-gap so the bottom safe-area padding (which the
 * strip already covers) isn't added on top of it.
 */
function frameGap(): number {
  if (!isIOS() || !isStandalone() || !window.matchMedia('(orientation: portrait)').matches) return 0
  const gap = Math.round(screen.height - window.innerHeight)
  return gap >= 16 && gap <= 120 ? gap : 0
}

/** Largest viewport height seen in the current orientation: the stable "keyboard closed" reference. */
let fullHeight = 0

const isEditable = (el: Element | null): boolean =>
  !!el &&
  (el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit'].includes(el.type)) ||
    (el as HTMLElement).isContentEditable)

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
    fullHeight = Math.max(fullHeight, window.innerHeight, height)
    // the keyboard can only be open while an editable is focused; this also forces a clean
    // closed state right after send() blurs the composer, whatever stale height iOS reports
    const open = isEditable(document.activeElement) && fullHeight - height > 120
    // measured only with the keyboard closed, where innerHeight reflects the web-view frame
    if (!open) root.style.setProperty('--frame-gap', `${frameGap()}px`)
    if (open) {
      root.style.setProperty('--vvh', `${height}px`)
      root.style.setProperty('--vvt', `${Math.max(0, Math.round(vv.offsetTop))}px`)
    } else {
      // never let a stale reading persist into the closed state (see note above)
      root.style.removeProperty('--vvh')
      root.style.removeProperty('--vvt')
    }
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
  window.addEventListener('orientationchange', () => {
    fullHeight = 0
    settle()
  })
  window.addEventListener('pageshow', settle)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') settle()
  })
  document.addEventListener('focusin', settle)
  document.addEventListener('focusout', () => {
    settle()
    // iOS often leaves the document itself scrolled after the keyboard closes; undo it once it
    // settles, not on every scroll event (which fights iOS mid-animation and feeds stale readings)
    setTimeout(() => {
      if (window.scrollY !== 0) window.scrollTo(0, 0)
    }, 50)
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
