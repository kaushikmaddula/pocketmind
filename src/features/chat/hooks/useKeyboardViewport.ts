import { useEffect, useState } from 'react'

/** CSS variable the chat shell uses for its height; unset = 100dvh. */
export const CHAT_VIEWPORT_VAR = '--chat-vh'

/**
 * iOS doesn't shrink the layout viewport (or dvh) when the keyboard opens, it pans instead.
 * While the keyboard is up, size the shell to the visual viewport so the composer sits on the keyboard
 * and the top bar stays put. Android (interactive-widget=resizes-content) never trips this.
 * Returns whether the on-screen keyboard is open.
 */
export function useKeyboardViewport(): boolean {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    let frame = 0
    const update = () => {
      frame = 0
      const isOpen = vv.scale <= 1.01 && window.innerHeight - vv.height > 120
      if (isOpen) {
        root.style.setProperty(CHAT_VIEWPORT_VAR, `${Math.round(vv.height)}px`)
        if (window.scrollY !== 0) window.scrollTo(0, 0)
      } else {
        root.style.removeProperty(CHAT_VIEWPORT_VAR)
      }
      setOpen(isOpen)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    vv.addEventListener('resize', schedule)
    vv.addEventListener('scroll', schedule)
    update()
    return () => {
      cancelAnimationFrame(frame)
      vv.removeEventListener('resize', schedule)
      vv.removeEventListener('scroll', schedule)
      root.style.removeProperty(CHAT_VIEWPORT_VAR)
    }
  }, [])

  return open
}
