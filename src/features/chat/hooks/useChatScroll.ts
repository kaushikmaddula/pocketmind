import { useLayoutEffect, useState, type RefObject } from 'react'
import type { Message } from '@/lib/types'
import { useReducedMotion } from './useMediaQuery'

/** A just-sent message settles this far below the top of the message area (= the list's top padding). */
export const ANCHOR_GAP_PX = 16
/** More content than this below the fold shows the scroll-to-bottom button (and means "not at the bottom"). */
export const BELOW_SLOP_PX = 32
/** A turn whose rows haven't rendered by then (e.g. the send failed) no longer moves the view. */
const TURN_TIMEOUT_MS = 15_000
const SCROLL_UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])

type MessageRef = Pick<Message, 'id' | 'role'>

/** Blank space needed below the content so the anchor can sit `gap` px below the top of a `viewport`-tall scroller. */
export function spacerHeight(viewport: number, anchorTop: number, contentEnd: number, gap = ANCHOR_GAP_PX): number {
  return Math.max(0, Math.round(viewport - gap - (contentEnd - anchorTop)))
}

export function scrollDuration(distance: number): number {
  return Math.round(Math.min(480, Math.max(220, 180 + Math.abs(distance) * 0.3)))
}

export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3
}

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
}

/**
 * ChatGPT-style scrolling for the message list:
 * - opening a chat starts at the bottom;
 * - a new turn scrolls its user message near the top and the reply streams in below it (a spacer after the
 *   list makes that possible for short histories); the stream is never followed past the fold;
 * - "scroll to bottom" follows the end until the user scrolls again;
 * - when the scroller resizes (keyboard, composer growth) while the end is in view, it stays in view.
 * Rows are found by `data-message-id`.
 */
export class ChatScroller {
  /** message pinned near the top: the last turn's user message */
  anchorId: string | undefined
  /** keep the end in view while content grows */
  follow = false
  /** the end of the content was in view at the last measurement */
  atEnd = true
  reducedMotion = false
  private lastId: string | undefined
  private lastUserId: string | undefined
  private pending: { afterId: string | undefined; at: number } | undefined
  private initialized = false
  private el: HTMLElement | null = null
  private content: HTMLElement | null = null
  private spacer: HTMLElement | null = null
  private touching = false
  private frame = 0
  private animating = false
  private buttonVisible = false
  private readonly onButtonChange: (visible: boolean) => void

  constructor(onButtonChange: (visible: boolean) => void) {
    this.onButtonChange = onButtonChange
  }

  attach(el: HTMLElement, content: HTMLElement, spacer: HTMLElement): () => void {
    this.el = el
    this.content = content
    this.spacer = spacer
    const onScroll = () => {
      if (!this.animating) this.measure()
    }
    const onTouchStart = () => {
      this.touching = true
      this.stopAnimation()
    }
    const onTouchMove = () => {
      this.follow = false
    }
    const onTouchEnd = () => {
      this.touching = false
    }
    const onWheel = (e: WheelEvent) => {
      this.stopAnimation()
      if (e.deltaY < 0) this.follow = false
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (!SCROLL_UP_KEYS.has(e.key)) return
      this.stopAnimation()
      this.follow = false
    }
    // a mouse press on the scroller itself (not a row) is a scrollbar drag
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.target !== el) return
      this.stopAnimation()
      this.follow = false
    }
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => this.handleResize(entries.some((e) => e.target === el)))
    observer?.observe(el)
    observer?.observe(content)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchEnd, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('keydown', onKeyDown)
    el.addEventListener('pointerdown', onPointerDown)
    return () => {
      observer?.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('keydown', onKeyDown)
      el.removeEventListener('pointerdown', onPointerDown)
      this.stopAnimation(false)
      this.el = this.content = this.spacer = null
    }
  }

  /** Call after every render with the current messages (undefined while loading). */
  sync(messages: readonly MessageRef[] | undefined): void {
    if (!messages) return
    let lastUserId: string | undefined
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') {
        lastUserId = messages[i]?.id
        break
      }
    }
    const lastId = messages.at(-1)?.id
    this.lastId = lastId
    this.lastUserId = lastUserId
    if (!this.initialized) {
      this.initialized = true
      if (messages.length && !this.pending) this.jumpToEnd()
      return
    }
    const pending = this.pending
    if (pending && lastId !== pending.afterId) {
      this.pending = undefined
      if (lastUserId && Date.now() - pending.at < TURN_TIMEOUT_MS) this.anchor(lastUserId, false)
    }
  }

  /** A send / regenerate / edit is starting: anchor its user message once the new reply row renders. */
  readonly expectTurn = (): void => {
    this.pending = { afterId: this.lastId, at: Date.now() }
  }

  /** Continuing the last reply in place: make room below it, but never scroll back up. */
  readonly expectContinue = (): void => {
    if (this.lastUserId) this.anchor(this.lastUserId, true)
  }

  readonly scrollToBottom = (): void => {
    this.follow = true
    this.animateTo(() => this.endTarget())
  }

  /** Layout changed: `viewportResized` = the scroller itself (keyboard, composer), otherwise the content. */
  handleResize(viewportResized: boolean): void {
    if (!this.el) return
    const wasAtEnd = this.atEnd
    this.layoutSpacer()
    // growing content is only followed in follow mode; a resized viewport keeps the end if it was in view
    if (!this.animating && !this.touching && (this.follow || (viewportResized && wasAtEnd))) this.keepEnd()
    if (!this.animating) this.measure()
  }

  private jumpToEnd(): void {
    const el = this.el
    if (!el) return
    this.follow = true
    el.scrollTop = el.scrollHeight
    this.measure()
  }

  private anchor(id: string, forwardOnly: boolean): void {
    const el = this.el
    if (!el) return
    this.anchorId = id
    this.follow = false
    this.layoutSpacer()
    const from = el.scrollTop
    this.animateTo(() => {
      const node = this.anchorNode(id)
      const target = node ? this.offsetOf(node) - ANCHOR_GAP_PX : from
      return forwardOnly ? Math.max(from, target) : target
    })
  }

  private anchorNode(id: string): Element | null {
    return this.content?.querySelector(`[data-message-id="${cssEscape(id)}"]`) ?? null
  }

  /** top of `node` in scroll-content coordinates; offset-based so entrance transforms don't skew it */
  private offsetOf(node: Element): number {
    const el = this.el!
    let top = 0
    let current: Element | null = node
    while (current instanceof HTMLElement && current !== el) {
      top += current.offsetTop
      current = current.offsetParent
    }
    if (current === el) return top
    // the scroller isn't the offset parent (not positioned): fall back to layout boxes
    return node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
  }

  /** bottom of the real content (the spacer excluded) in scroll-content coordinates */
  private contentEnd(): number {
    const content = this.content!
    return this.offsetOf(content) + content.offsetHeight
  }

  private endTarget(): number {
    return Math.max(0, this.contentEnd() - this.el!.clientHeight)
  }

  /** Scrolls down (never up) just enough to show the end of the content. */
  private keepEnd(): void {
    const el = this.el!
    const target = this.endTarget()
    if (target > el.scrollTop + 1) el.scrollTop = target
  }

  private layoutSpacer(): void {
    const { el, spacer } = this
    if (!el || !spacer) return
    let height = 0
    if (this.anchorId) {
      const node = this.anchorNode(this.anchorId)
      if (node) height = spacerHeight(el.clientHeight, this.offsetOf(node), this.contentEnd())
      else this.anchorId = undefined
    }
    const px = `${height}px`
    if (spacer.style.height !== px) spacer.style.height = px
  }

  private measure(): void {
    const el = this.el
    if (!el || !this.content) return
    const below = this.contentEnd() - el.scrollTop - el.clientHeight
    this.atEnd = below <= BELOW_SLOP_PX
    this.setButton(!this.atEnd)
  }

  private setButton(visible: boolean): void {
    if (visible === this.buttonVisible) return
    this.buttonVisible = visible
    this.onButtonChange(visible)
  }

  /** Eased scroll whose target is re-read every frame, so it tracks content that keeps growing. */
  private animateTo(target: () => number): void {
    const el = this.el
    if (!el) return
    this.stopAnimation(false)
    this.setButton(false)
    const from = el.scrollTop
    const distance = target() - from
    if (this.reducedMotion || typeof requestAnimationFrame !== 'function' || Math.abs(distance) < 2) {
      el.scrollTop = target()
      this.measure()
      return
    }
    const duration = scrollDuration(distance)
    const start = performance.now()
    this.animating = true
    const step = (now: number) => {
      const current = this.el
      if (!current) return
      const t = Math.min(1, Math.max(0, (now - start) / duration))
      current.scrollTop = from + (target() - from) * easeOutCubic(t)
      if (t < 1) {
        this.frame = requestAnimationFrame(step)
        return
      }
      this.frame = 0
      this.animating = false
      this.measure()
    }
    this.frame = requestAnimationFrame(step)
  }

  private stopAnimation(remeasure = true): void {
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    if (!this.animating) return
    this.animating = false
    if (remeasure) this.measure()
  }
}

export interface ChatScroll {
  /** content is hidden below the fold */
  showScrollButton: boolean
  scroller: ChatScroller
}

export function useChatScroll(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  spacerRef: RefObject<HTMLElement | null>,
  messages: readonly MessageRef[] | undefined,
): ChatScroll {
  const [showScrollButton, setShowScrollButton] = useState(false)
  const [scroller] = useState(() => new ChatScroller(setShowScrollButton))
  const reducedMotion = useReducedMotion()

  useLayoutEffect(() => {
    const el = scrollRef.current
    const content = contentRef.current
    const spacer = spacerRef.current
    if (!el || !content || !spacer) return
    return scroller.attach(el, content, spacer)
  }, [scroller, scrollRef, contentRef, spacerRef])

  useLayoutEffect(() => {
    scroller.reducedMotion = reducedMotion
  }, [scroller, reducedMotion])

  useLayoutEffect(() => scroller.sync(messages), [scroller, messages])

  return { showScrollButton, scroller }
}
