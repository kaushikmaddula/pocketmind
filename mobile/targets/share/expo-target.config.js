/**
 * PocketMind share extension: share text, links, images and PDFs from any app → Ask / Save to Library / Make a task.
 * Native SwiftUI (no React Native) so it opens instantly and stays well under the extension memory limit.
 *
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = (config) => ({
  type: 'share',
  name: 'PocketMindShare',
  displayName: 'PocketMind',
  bundleIdentifier: '.share',
  deploymentTarget: '18.0',
  frameworks: ['SwiftUI', 'UniformTypeIdentifiers'],
  colors: {
    $accent: { light: '#4f46e5', dark: '#8e9cff' },
  },
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
})
