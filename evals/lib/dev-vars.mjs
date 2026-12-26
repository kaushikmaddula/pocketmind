/**
 * Writes brain/.dev.vars (gitignored) for a local `wrangler dev`: the OpenRouter key from the Keychain and a fresh
 * random local owner token. Prints only the token's file location, never the values.
 *   node evals/lib/dev-vars.mjs
 */
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { openRouterKey } from './key.mjs'

const file = new URL('../../brain/.dev.vars', import.meta.url)
const token = randomBytes(24).toString('base64url')
writeFileSync(file, `OPENROUTER_API_KEY=${openRouterKey()}\nOWNER_TOKEN=${token}\n`, { mode: 0o600 })
writeFileSync(new URL('../../brain/.dev.vars.token', import.meta.url), token, { mode: 0o600 })
console.log('wrote brain/.dev.vars and brain/.dev.vars.token (both gitignored)')
