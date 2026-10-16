/**
 * PocketMind widget extension: home-screen + lock-screen widgets, the deep-research Live Activity and the
 * Control Center "Ask PocketMind" control. Colours port the v1 design tokens (src/index.css) — light + dark.
 *
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = (config) => ({
  type: 'widget',
  name: 'PocketMindWidgets',
  displayName: 'PocketMind',
  bundleIdentifier: '.widgets',
  deploymentTarget: '18.0',
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit', 'AppIntents'],
  colors: {
    $accent: { light: '#4f46e5', dark: '#8e9cff' },
    $widgetBackground: { light: '#ffffff', dark: '#212121' },
    PMSurface: { light: '#f4f4f4', dark: '#2f2f2f' },
    PMText: { light: '#0d0d0d', dark: '#ececec' },
    PMMuted: { light: '#6a6a6a', dark: '#a4a4a4' },
    PMDanger: { light: '#dc2626', dark: '#ff7a7a' },
    PMSuccess: { light: '#16a34a', dark: '#4ade80' },
  },
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
})
