import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

const NEAR_BOTTOM_PX = 80
/** scroll events this soon after a wheel/key press count as user scrolling */
const INPUT_WINDOW_MS = 250
const MOMENTUM_GAP_MS = 150

/**
 * Keeps a scroll container pinned to the bottom while its content grows, unless the user scrolls up.
 * Only real input (touch, wheel, keys, scrollbar drag) can unpin; scroll events caused by layout
 * (content growth, clamping, scroll anchoring) can only re-pin. Auto-scroll pauses while a finger is down.
 */
export function useAutoScroll(scrollRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>) {
  const [atBottom, setAtBottom] = useState(true)
  const stick = useRef(true)

  useEffect(() => {
    const el = scrollRef.current
    const content = contentRef.current
    if (!el || !content) return
    let touching = false
    let dragging = false
    let userUntil = 0
    const markUser = (ms: number) => {
      userUntil = performance.now() + ms
    }
    const distance = () => el.scrollHeight - el.scrollTop - el.clientHeight
    const pin = () => {
      if (stick.current && !touching && !dragging) el.scrollTop = el.scrollHeight
    }
    const onScroll = () => {
      const near = distance() < NEAR_BOTTOM_PX
      const held = touching || dragging
      const byUser = held || performance.now() < userUntil
      // keep momentum / inertia scrolling attributed to the user while events keep coming
      if (byUser && !held) markUser(MOMENTUM_GAP_MS)
      if (byUser) stick.current = near
      else if (near) stick.current = true
      setAtBottom(near || stick.current)
    }
    const onWheel = (e: WheelEvent) => {
      markUser(INPUT_WINDOW_MS)
      if (e.deltaY < 0) stick.current = false
    }
    const onKeyDown = () => markUser(INPUT_WINDOW_MS)
    const onTouchStart = () => {
      touching = true
    }
    const onTouchEnd = () => {
      touching = false
      markUser(MOMENTUM_GAP_MS)
    }
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') dragging = true
    }
    const onPointerUp = () => {
      dragging = false
    }
    const observer = new ResizeObserver(pin)
    observer.observe(content)
    observer.observe(el)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('keydown', onKeyDown)
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchEnd, { passive: true })
    el.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    pin()
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('keydown', onKeyDown)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
      el.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [scrollRef, contentRef])

  const scrollToBottom = useCallback(
    (smooth = true) => {
      const el = scrollRef.current
      if (!el) return
      stick.current = true
      setAtBottom(true)
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    },
    [scrollRef],
  )

  return { atBottom, scrollToBottom }
}
