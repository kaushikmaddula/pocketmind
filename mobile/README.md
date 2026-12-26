# PocketMind for iPhone

The [beta guide](../docs/IPHONE-BETA.md) covers native features, privacy boundaries, testing and signing. The app uses Expo Router, React Native and Swift. It connects to the private [Brain](../brain/README.md).

## Local development

Use Node 22 or later. From this directory run `npm ci`, `npm run typecheck`, `npm run lint`, `npm run test:native` and `npm test -- --watchman=false --runInBand`. Run `npm start` with a development build. For internal testing on a Mac, use `./scripts/build-internal-ios.sh` with EAS CLI 28.5.0 or newer. See the beta guide for signing and export settings. No server credentials belong in the app or Expo environment.

The app extension sources live in `targets/` and the host Swift module in `modules/ios-app/`. Expo generates the Xcode project. The shared TypeScript protocol lives at `../shared/protocol.ts`. Keep both directories in your checkout.
