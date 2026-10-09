import { db } from '@/lib/db'

/** The only PIN recovery: wipe IndexedDB + localStorage and start over at onboarding. */
export async function resetApp(): Promise<void> {
  try {
    await db.delete({ disableAutoOpen: true })
  } catch {
    try {
      if (!db.isOpen()) await db.open()
      await Promise.all(db.tables.map((t) => t.clear()))
    } catch {
      // nothing else to try; onboarding starts over either way
    }
  }
  try {
    localStorage.clear()
  } catch {
    // storage unavailable
  }
  window.location.replace('/welcome')
}
