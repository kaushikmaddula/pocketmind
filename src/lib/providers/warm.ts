import type { ProviderId } from '@/lib/types'
import { lastOriginUse, touchOrigin } from './http'
import { OPENAI_BASE } from './openai'
import { OPENROUTER_BASE } from './openrouter'
import { XAI_BASE } from './xai'

/** Origins are re-warmed at most this often; real requests count as warming too. */
export const WARM_INTERVAL_MS = 45_000

/** Key-less, cheap URLs on each API origin; any answer (a 404 is fine) leaves a reusable connection behind. */
const WARM_URLS: Record<ProviderId, string> = {
  openrouter: OPENROUTER_BASE,
  openai: OPENAI_BASE,
  xai: XAI_BASE,
}

/**
 * Opens (or keeps open) a connection to the provider's API origin so the next request skips DNS + TCP + TLS.
 * Opaque no-cors HEAD without credentials, matching send()'s credentials mode so both share one socket pool.
 */
export function warmConnection(provider: ProviderId): void {
  try {
    const url = WARM_URLS[provider]
    if (!url || typeof fetch !== 'function') return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const now = Date.now()
    const last = lastOriginUse(url)
    if (last !== undefined && now - last < WARM_INTERVAL_MS) return
    touchOrigin(url, now)
    void Promise.resolve(fetch(url, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', credentials: 'omit' })).catch(() => undefined)
  } catch {
    // best effort
  }
}
