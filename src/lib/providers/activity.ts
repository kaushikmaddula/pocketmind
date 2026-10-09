let active = 0

/** True while any streamChat / completeText call is in flight; background work (catalog refresh) waits for it. */
export function isChatActive(): boolean {
  return active > 0
}

export async function trackChat<T>(run: () => Promise<T>): Promise<T> {
  active++
  try {
    return await run()
  } finally {
    active--
  }
}
