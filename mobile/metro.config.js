// Metro must watch ../shared so the app can import the Brain protocol types (shared/protocol.ts).
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../shared')]

module.exports = config
