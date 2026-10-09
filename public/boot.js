/*
 * Runs synchronously in <head>, before any CSS/JS (external file: the CSP blocks inline scripts).
 *
 * 1. iOS 26+ bug: Home-Screen web apps that ship a web manifest or the black-translucent status-bar
 *    meta are laid out through a legacy path whose native web-view frame is short by the status-bar
 *    height, leaving an unpaintable strip at the bottom (painted with the launch-time page colour —
 *    white). Without that markup iOS 26 still opens the app standalone, edge-to-edge and without the gap.
 *    So the PWA markup is only added where it's safe: everything except iOS/iPadOS 26+.
 *    iOS 26 freezes the OS version in the user agent (and Home-Screen apps omit "Version/"), so 26+ is
 *    detected by CSS features Safari 26 shipped (anchor positioning / scroll-driven animations).
 * 2. Applies the last-used theme before first paint, so launch (and any system-painted area) uses the
 *    app's background colour instead of white.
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
  if (!ios26) {
    add('link', { rel: 'manifest', href: '/manifest.webmanifest' })
    add('meta', { name: 'mobile-web-app-capable', content: 'yes' })
    if (isIOS) {
      add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' })
      add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' })
      add('meta', { name: 'apple-mobile-web-app-title', content: 'PocketMind' })
    }
  }

  try {
    var theme = localStorage.getItem('pm.theme')
    if (theme === 'dark' || theme === 'light') root.setAttribute('data-theme', theme)
  } catch (e) {
    /* storage unavailable */
  }
})()
