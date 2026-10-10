import { useEffect, useState } from 'react'

/*
 * Hidden layout inspector for diagnosing the iOS bottom gap on a real device.
 * Toggle: tap "PocketMind vX" at the bottom of Settings 5 times (or open the app with ?debug=1).
 * While on: the document background turns magenta (any magenta band = our layout exposing the page
 * behind it; a band that stays white is outside the web view), screen shells get a cyan outline,
 * docks a yellow one, a red bar marks the layout-viewport bottom and a green bar the safe-area line.
 * No keys or chat content are shown.
 */

const STORAGE_KEY = 'pm.debug'
const listeners = new Set<() => void>()

export function isInspectorOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function toggleInspector(): boolean {
  const next = !isInspectorOn()
  try {
    if (next) localStorage.setItem(STORAGE_KEY, '1')
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* storage unavailable */
  }
  for (const l of listeners) l()
  return next
}

if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === '1') {
  try {
    localStorage.setItem(STORAGE_KEY, '1')
  } catch {
    /* storage unavailable */
  }
}

function readInsets(): { top: number; bottom: number } {
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)'
  document.body.appendChild(probe)
  const cs = getComputedStyle(probe)
  const out = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 }
  probe.remove()
  return out
}

const r = (n: number | undefined) => (n === undefined ? '-' : Math.round(n * 10) / 10)

function snapshot(): string[] {
  const vv = window.visualViewport
  const root = document.documentElement
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
  const insets = readInsets()
  const shells = [...document.querySelectorAll<HTMLElement>('.viewport-fixed')]
  const shell = shells.at(-1)?.getBoundingClientRect()
  const dock = document.querySelector<HTMLElement>('.viewport-dock')?.getBoundingClientRect()
  const composer = document.querySelector<HTMLElement>('textarea')?.getBoundingClientRect()
  const ios = /OS (\d+)_(\d+)/.exec(navigator.userAgent)
  return [
    `iOS ${ios ? `${ios[1]}.${ios[2]}` : '?'} · ${standalone ? 'standalone' : 'browser'} · dpr ${window.devicePixelRatio} · theme ${root.dataset.theme}`,
    `boot ios=${root.dataset.ios ?? '?'} · manifest ${document.querySelector('link[rel="manifest"]') ? 'yes' : 'no'} · status-bar ${document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute('content') ?? 'default'}`,
    `screen ${screen.width}×${screen.height} · inner ${window.innerWidth}×${window.innerHeight}`,
    `docEl ${root.clientWidth}×${root.clientHeight} · scrollY ${r(window.scrollY)} · body.scrollTop ${r(document.body.scrollTop)}`,
    `vv ${r(vv?.width)}×${r(vv?.height)} · offTop ${r(vv?.offsetTop)} · pageTop ${r(vv?.pageTop)} · scale ${r(vv?.scale)}`,
    `safe top ${insets.top} · bottom ${insets.bottom} · frame-gap ${root.style.getPropertyValue('--frame-gap') || '0'} · kb ${root.dataset.keyboard ?? '-'} · --vvh ${root.style.getPropertyValue('--vvh') || 'unset'}`,
    `shell top ${r(shell?.top)} bottom ${r(shell?.bottom)} h ${r(shell?.height)} (${shells.length})`,
    `dock top ${r(dock?.top)} bottom ${r(dock?.bottom)} h ${r(dock?.height)} · input bottom ${r(composer?.bottom)}`,
  ]
}

const DEBUG_CSS = `
html, body { background: #ff00ff !important; }
.viewport-fixed { outline: 2px solid #00e5ff !important; outline-offset: -2px; }
.viewport-dock { outline: 2px solid #ffd400 !important; outline-offset: -2px; }
`

export function LayoutInspector() {
  const [on, setOn] = useState(isInspectorOn)
  const [lines, setLines] = useState<string[]>([])

  useEffect(() => {
    const sync = () => setOn(isInspectorOn())
    listeners.add(sync)
    return () => {
      listeners.delete(sync)
    }
  }, [])

  useEffect(() => {
    if (!on) return
    let frame = 0
    const tick = () => {
      setLines(snapshot())
      frame = window.setTimeout(tick, 250)
    }
    tick()
    return () => window.clearTimeout(frame)
  }, [on])

  if (!on) return null
  return (
    <>
      <style>{DEBUG_CSS}</style>
      <div aria-hidden style={{ position: 'fixed', left: 0, right: 0, bottom: 0, height: 3, background: '#ff2d2d', zIndex: 2147483646, pointerEvents: 'none' }} />
      <div
        aria-hidden
        style={{ position: 'fixed', left: 0, right: 0, bottom: 'env(safe-area-inset-bottom)', height: 2, background: '#22e06b', zIndex: 2147483646, pointerEvents: 'none' }}
      />
      <div
        aria-hidden
        style={{
          position: 'fixed',
          top: 'calc(env(safe-area-inset-top) + 56px)',
          left: 8,
          right: 8,
          zIndex: 2147483647,
          pointerEvents: 'none',
          background: 'rgba(0,0,0,0.78)',
          color: '#9fffb0',
          font: '10.5px/1.45 ui-monospace, Menlo, monospace',
          padding: '6px 8px',
          borderRadius: 8,
          whiteSpace: 'pre-wrap',
        }}
      >
        {lines.join('\n')}
      </div>
    </>
  )
}
