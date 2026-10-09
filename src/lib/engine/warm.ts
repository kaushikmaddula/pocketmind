import { warmUp } from '@/lib/providers'
import { PROVIDER_IDS, type ProviderId, type Settings } from '@/lib/types'
import { startMemoryCache } from './memoryCache'

/** Opens (or refreshes) the connection to a provider so the next request skips DNS + TCP + TLS. Never throws. */
export function warmProvider(provider: ProviderId | undefined): void {
  if (!provider) return
  try {
    warmUp(provider)
  } catch {
    // best effort
  }
}

let started = false

function afterFirstPaint(cb: () => void): void {
  if (typeof requestAnimationFrame !== 'function') {
    setTimeout(cb, 0)
    return
  }
  requestAnimationFrame(() => setTimeout(cb, 0))
}

/** Once per app run, after the first paint: warm every configured provider and load the memory cache. */
export function warmAtStartup(settings: Pick<Settings, 'keys'>): void {
  if (started) return
  started = true
  afterFirstPaint(() => {
    for (const provider of PROVIDER_IDS) if (settings.keys[provider]) warmProvider(provider)
    startMemoryCache()
  })
}
