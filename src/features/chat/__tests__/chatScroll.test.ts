import { describe, expect, it, vi } from 'vitest'
import type { MessageRole } from '@/lib/types'
import { ANCHOR_GAP_PX, ChatScroller, spacerHeight } from '../hooks/useChatScroll'

interface Row {
  id: string
  role: MessageRole
  height: number
}

/** A scroller with fake layout (jsdom has none): rows stack from y=0, the spacer follows the content. */
function setup(initialRows: Row[], viewport = 600) {
  const state = { rows: initialRows, viewport, scrollTop: 0 }
  const el = document.createElement('main')
  const content = document.createElement('div')
  const spacer = document.createElement('div')
  el.append(content, spacer)
  const nodes = new Map<string, HTMLElement>()

  const contentHeight = () => state.rows.reduce((sum, r) => sum + r.height, 0)
  const scrollHeight = () => contentHeight() + (parseFloat(spacer.style.height) || 0)
  const maxScroll = () => Math.max(0, scrollHeight() - state.viewport)

  Object.defineProperties(el, {
    clientHeight: { get: () => state.viewport },
    scrollHeight: { get: scrollHeight },
    scrollTop: {
      get: () => state.scrollTop,
      set: (v: number) => {
        state.scrollTop = Math.min(maxScroll(), Math.max(0, v))
      },
    },
  })
  Object.defineProperties(content, {
    offsetTop: { get: () => 0 },
    offsetHeight: { get: contentHeight },
    offsetParent: { get: () => el },
  })

  const render = (rows: Row[]) => {
    state.rows = rows
    content.replaceChildren()
    let top = 0
    for (const row of rows) {
      let node = nodes.get(row.id)
      if (!node) {
        node = document.createElement('div')
        node.dataset.messageId = row.id
        nodes.set(row.id, node)
      }
      const y = top
      Object.defineProperties(node, {
        offsetTop: { get: () => y, configurable: true },
        offsetParent: { get: () => el, configurable: true },
      })
      content.append(node)
      top += row.height
    }
    state.scrollTop = Math.min(maxScroll(), state.scrollTop)
  }
  render(initialRows)

  const onButton = vi.fn()
  const scroller = new ChatScroller(onButton)
  scroller.reducedMotion = true // instant scrolls, no frames to wait for
  scroller.attach(el, content, spacer)

  return {
    el,
    scroller,
    onButton,
    state,
    spacerPx: () => parseFloat(spacer.style.height) || 0,
    contentEnd: contentHeight,
    /** re-render with new rows and let the controller see them (layout effect + ResizeObserver) */
    update(rows: Row[]) {
      render(rows)
      scroller.sync(rows)
      scroller.handleResize(false)
    },
    resizeViewport(height: number) {
      state.viewport = height
      state.scrollTop = Math.min(maxScroll(), state.scrollTop)
      scroller.handleResize(true)
    },
  }
}

const history: Row[] = [
  { id: 'u1', role: 'user', height: 100 },
  { id: 'a1', role: 'assistant', height: 1000 },
]

describe('spacerHeight', () => {
  it('fills the space below a short turn so its first message can sit near the top', () => {
    expect(spacerHeight(600, 1100, 1210)).toBe(600 - ANCHOR_GAP_PX - 110)
    expect(spacerHeight(600, 0, 2000)).toBe(0)
  })
})

describe('ChatScroller', () => {
  it('opens an existing chat at the bottom', () => {
    const t = setup(history)
    t.scroller.sync(history)
    expect(t.el.scrollTop).toBe(1100 - 600)
    expect(t.scroller.atEnd).toBe(true)
  })

  it('moves a new turn’s user message near the top and keeps the reply from being followed past the fold', () => {
    const t = setup(history)
    t.scroller.sync(history)
    t.scroller.expectTurn()
    // the controller waits for the new rows
    t.update(history)
    expect(t.el.scrollTop).toBe(500)

    const turn: Row[] = [...history, { id: 'u2', role: 'user', height: 80 }, { id: 'a2', role: 'assistant', height: 30 }]
    t.update(turn)
    expect(t.spacerPx()).toBe(spacerHeight(600, 1100, 1210))
    expect(t.el.scrollTop).toBe(1100 - ANCHOR_GAP_PX)

    // the reply streams in: the spacer shrinks first, then content goes below the fold without scrolling
    t.update([...turn.slice(0, 3), { id: 'a2', role: 'assistant', height: 300 }])
    expect(t.el.scrollTop).toBe(1100 - ANCHOR_GAP_PX)
    expect(t.onButton).not.toHaveBeenLastCalledWith(true)
    t.update([...turn.slice(0, 3), { id: 'a2', role: 'assistant', height: 1200 }])
    expect(t.spacerPx()).toBe(0)
    expect(t.el.scrollTop).toBe(1100 - ANCHOR_GAP_PX)
    expect(t.onButton).toHaveBeenLastCalledWith(true)
  })

  it('follows the end after "scroll to bottom" until the user scrolls up', () => {
    const t = setup(history)
    t.scroller.sync(history)
    t.el.dispatchEvent(new Event('touchstart'))
    t.el.dispatchEvent(new Event('touchmove'))
    t.el.dispatchEvent(new Event('touchend'))
    t.el.scrollTop = 0
    t.el.dispatchEvent(new Event('scroll'))
    expect(t.onButton).toHaveBeenLastCalledWith(true)

    t.scroller.scrollToBottom()
    expect(t.el.scrollTop).toBe(500)
    t.update([history[0]!, { id: 'a1', role: 'assistant', height: 1400 }])
    expect(t.el.scrollTop).toBe(900)

    t.el.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 }))
    t.update([history[0]!, { id: 'a1', role: 'assistant', height: 1800 }])
    expect(t.el.scrollTop).toBe(900)
  })

  it('keeps the end in view when the keyboard resizes the scroller, unless the user had scrolled up', () => {
    const t = setup(history)
    t.scroller.sync(history)
    t.resizeViewport(300)
    expect(t.el.scrollTop).toBe(1100 - 300)
    t.resizeViewport(600)
    expect(t.el.scrollTop).toBe(1100 - 600)

    t.el.dispatchEvent(new Event('touchstart'))
    t.el.dispatchEvent(new Event('touchmove'))
    t.el.dispatchEvent(new Event('touchend'))
    t.el.scrollTop = 200
    t.el.dispatchEvent(new Event('scroll'))
    t.resizeViewport(300)
    expect(t.el.scrollTop).toBe(200)
  })

  it('never scrolls back up when continuing a long reply', () => {
    const t = setup(history)
    t.scroller.sync(history)
    t.scroller.expectContinue()
    expect(t.el.scrollTop).toBe(500)
    expect(t.scroller.anchorId).toBe('u1')
  })
})
