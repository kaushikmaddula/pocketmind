/** OpenRouter key for local live runs: $OPENROUTER_API_KEY, else the macOS Keychain item. Never printed. */
import { execFileSync } from 'node:child_process'

export function openRouterKey(): string {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY
  try {
    return execFileSync('security', ['find-generic-password', '-s', 'codex-openrouter-api-key', '-w'], { encoding: 'utf8' }).trim()
  } catch {
    throw new Error('Set OPENROUTER_API_KEY (or add the Keychain item codex-openrouter-api-key).')
  }
}
