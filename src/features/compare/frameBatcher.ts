type Schedule = (cb: () => void) => number

const raf: Schedule = (cb) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number)

/** Coalesces many keyed updates into one `apply` call per animation frame; the latest value per key wins. */
export function createFrameBatcher<T>(apply: (batch: Map<string, T>) => void, schedule: Schedule = raf): (key: string, value: T) => void {
  let pending = new Map<string, T>()
  let scheduled = false

  const flush = () => {
    scheduled = false
    const batch = pending
    pending = new Map()
    if (batch.size) apply(batch)
  }

  return (key, value) => {
    pending.set(key, value)
    if (!scheduled) {
      scheduled = true
      schedule(flush)
    }
  }
}
