/**
 * OpenRouter key for local live runs: $OPENROUTER_API_KEY, else the macOS Keychain item the project uses.
 * Never printed or written anywhere.
 */
import { execFileSync } from 'node:child_process'

export function openRouterKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY
  try {
    return execFileSync('security', ['find-generic-password', '-s', 'codex-openrouter-api-key', '-w'], { encoding: 'utf8' }).trim()
  } catch {
    throw new Error('Set OPENROUTER_API_KEY (or add the Keychain item codex-openrouter-api-key).')
  }
}
