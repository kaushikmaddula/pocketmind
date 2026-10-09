import { liveQuery, type Subscription } from 'dexie'
import { buildMemoryPrompt } from '@/lib/memory'

/**
 * The formatted memory block, kept in memory and rebuilt by Dexie liveQuery only when memories or settings change,
 * so a send never waits on reading every memory.
 */
let subscription: Subscription | undefined
let ready = false
let value: string | null = null

export function startMemoryCache(): void {
  if (subscription) return
  subscription = liveQuery(() => buildMemoryPrompt()).subscribe({
    next(prompt) {
      value = prompt
      ready = true
    },
    error() {
      ready = false
    },
  })
}

/** The memory block (null = none / memory off globally). Instant once the cache is warm. Never rejects. */
export async function cachedMemoryPrompt(): Promise<string | null> {
  startMemoryCache()
  if (ready) return value
  return buildMemoryPrompt().catch(() => null)
}

/** Current value without waiting; undefined until the cache has loaded. */
export function peekMemoryPrompt(): string | null | undefined {
  startMemoryCache()
  return ready ? value : undefined
}

/** Tests only. */
export function resetMemoryCache(): void {
  subscription?.unsubscribe()
  subscription = undefined
  ready = false
  value = null
}
