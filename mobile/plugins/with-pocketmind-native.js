/**
 * PocketMind native integrations — one config plugin so app.json stays small.
 *
 * What it sets (all iOS):
 * - Minimum iOS 18.0: Control Center controls, OpenURLIntent and interactive widgets need it, and the owner's
 *   iPhone runs a current iOS. Foundation Models (iOS 26+) is checked at runtime.
 * - App Group `group.com.kaushikmaddula.pocketmind`: the app, widgets, share extension and Siri intents share the
 *   Brain URL, a small cache and the share inbox through it. The owner token lives in the Keychain under the same
 *   group (an App Group id doubles as a keychain access group, so no extra entitlement is needed).
 * - Live Activities (deep-research progress on the Lock Screen and Dynamic Island).
 *
 * Must be listed BEFORE `@bacons/apple-targets` in app.json: that plugin mirrors the app's App Group entitlement into
 * each extension at the time it runs.
 */
const { withInfoPlist, withEntitlementsPlist } = require('expo/config-plugins')

const DEFAULTS = {
  appGroup: 'group.com.kaushikmaddula.pocketmind',
  deploymentTarget: '18.0',
}

/** @param {import('expo/config').ExpoConfig} config */
function withPocketMindNative(config, props = {}) {
  const options = { ...DEFAULTS, ...props }

  // Static config edits (read by later plugins such as apple-targets, so they must happen eagerly, not in a mod).
  config.ios = config.ios ?? {}
  config.ios.deploymentTarget = options.deploymentTarget
  config.ios.entitlements = config.ios.entitlements ?? {}
  const groups = new Set(config.ios.entitlements['com.apple.security.application-groups'] ?? [])
  groups.add(options.appGroup)
  config.ios.entitlements['com.apple.security.application-groups'] = [...groups]

  config = withEntitlementsPlist(config, (c) => {
    const current = new Set(c.modResults['com.apple.security.application-groups'] ?? [])
    current.add(options.appGroup)
    c.modResults['com.apple.security.application-groups'] = [...current]
    return c
  })

  config = withInfoPlist(config, (c) => {
    c.modResults.NSSupportsLiveActivities = true
    // Read by the Swift side so the group id is defined in one place.
    c.modResults.PocketMindAppGroup = options.appGroup
    return c
  })

  return config
}

module.exports = withPocketMindNative
