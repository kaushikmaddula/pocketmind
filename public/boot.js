/*
 * Runs synchronously in <head>, before any CSS/JS (external file: the CSP blocks inline scripts).
 *
 * 1. Adds the web-app markup (manifest + Apple metas) so "Add to Home Screen" always opens PocketMind as an
 *    app, never as a Safari bookmark with browser bars.
 *    Known iOS 26 bug with this markup: the native web-view frame can come up short by the status-bar
 *    height, leaving a strip below the page that the page can't paint. iOS fills it with the page
 *    background captured at launch, so (2) makes that the app's own colour, and lib/viewport.ts detects
 *    the short frame (--frame-gap) so the composer doesn't add home-indicator padding on top of it.
 * 2. Applies the last-used theme before first paint (no white flash, no white system strip).
 *
 * iOS 26 freezes the OS version in the user agent, so 26+ is detected by CSS features Safari 26 shipped
 * (anchor positioning / scroll-driven animations); recorded on <html data-ios> for the layout inspector.
 */
;(function () {
  var doc = document
  var root = doc.documentElement
  var head = doc.head
  var ua = navigator.userAgent || ''
  var isIOS = /\b(iPhone|iPad|iPod)\b/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  var supports = function (rule) {
    try {
      return !!(window.CSS && CSS.supports(rule))
    } catch (e) {
      return false
    }
  }
  var ios26 = isIOS && (supports('anchor-name: --pm') || supports('animation-timeline: scroll()'))
  root.setAttribute('data-ios', isIOS ? (ios26 ? '26+' : 'legacy') : 'no')

  var add = function (tag, attrs) {
    var el = doc.createElement(tag)
    for (var k in attrs) el.setAttribute(k, attrs[k])
    head.appendChild(el)
  }
  add('link', { rel: 'manifest', href: '/manifest.webmanifest' })
  add('meta', { name: 'mobile-web-app-capable', content: 'yes' })
  if (isIOS) {
    add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' })
    add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' })
    add('meta', { name: 'apple-mobile-web-app-title', content: 'PocketMind' })
  }

  try {
    var theme = localStorage.getItem('pm.theme')
    if (theme === 'dark' || theme === 'light') root.setAttribute('data-theme', theme)
  } catch (e) {
    /* storage unavailable */
  }
})()
