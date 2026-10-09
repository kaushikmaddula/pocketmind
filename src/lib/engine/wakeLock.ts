interface Sentinel {
  release(): Promise<void>
  addEventListener?(type: 'release', listener: () => void): void
}

interface WakeLockApi {
  request(type: 'screen'): Promise<Sentinel>
}

let holders = 0
let sentinel: Sentinel | null = null
let requesting = false
let listening = false

function api(): WakeLockApi | undefined {
  if (typeof navigator === 'undefined') return undefined
  return (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock
}

function drop(): void {
  const s = sentinel
  sentinel = null
  s?.release().catch(() => undefined)
}

async function acquire(): Promise<void> {
  const wakeLock = api()
  if (!wakeLock || sentinel || requesting || holders === 0) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  requesting = true
  try {
    const s = await wakeLock.request('screen')
    sentinel = s
    s.addEventListener?.('release', () => {
      if (sentinel === s) sentinel = null
    })
    if (holders === 0) drop()
  } catch {
    // denied (low battery, no user activation, unsupported): streaming works without it
  } finally {
    requesting = false
  }
}

function listen(): void {
  if (listening || typeof document === 'undefined') return
  listening = true
  // the system releases the lock whenever the page is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && holders > 0) void acquire()
  })
}

/** Keeps the screen awake (where supported) until the returned release is called. Never throws. */
export function holdWakeLock(): () => void {
  if (!api()) return () => undefined
  holders++
  listen()
  void acquire()
  let released = false
  return () => {
    if (released) return
    released = true
    holders = Math.max(0, holders - 1)
    if (holders === 0) drop()
  }
}
