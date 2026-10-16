import { expect, it } from 'vitest'
import pkg from '../../../package.json'
import { APP_VERSION } from '../version'

it('package.json carries the same version as the app', () => {
  expect(pkg.version).toBe(APP_VERSION)
})
