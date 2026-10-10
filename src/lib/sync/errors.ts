import { SyncHttpError } from './api'
import { SyncCryptoError } from './crypto'
import { SnapshotDamagedError, SnapshotTooLargeError } from './parts'
import { SnapshotFormatError } from './snapshot'

/** True for failures that simply mean "no network right now" (retried quietly). */
export function isOffline(e: unknown): boolean {
  return e instanceof SyncHttpError && e.code === 'offline'
}

/** Server instances learn about a new claim within about a minute; until then "unknown id" is expected. */
export const REGISTRATION_SETTLE_MS = 5 * 60_000

/** Background failures that the scheduler's retries resolve on their own: no toast, no error line. */
export function isTransient(e: unknown, registeredAt: number | undefined, now = Date.now()): boolean {
  if (isOffline(e)) return true
  if (!(e instanceof SyncHttpError)) return false
  if (e.code === 'rate_limited') return true
  return e.code === 'unknown_id' && registeredAt !== undefined && now - registeredAt < REGISTRATION_SETTLE_MS
}

export function friendlySyncError(e: unknown): string {
  if (e instanceof SyncHttpError) {
    switch (e.code) {
      case 'offline':
        return 'You’re offline. Cloud backup will catch up when you’re back online.'
      case 'unknown_id':
      case 'not_found':
        return 'No backup found for this code.'
      case 'forbidden':
        return 'This code doesn’t match the cloud backup.'
      case 'registry_full':
        return 'Cloud backup already holds 3 recovery codes. Turn it off with “Delete cloud copy” on an install you no longer use, then try again.'
      case 'too_large':
        return 'Part of your backup is too large to upload.'
      case 'suspended':
        return 'Cloud storage reached Vercel’s free monthly limit. Backups resume when it resets.'
      case 'rate_limited':
        return 'Cloud backup is busy. It’ll try again shortly.'
      default:
        return 'Cloud backup is unavailable right now. It’ll try again automatically.'
    }
  }
  if (e instanceof SyncCryptoError || e instanceof SnapshotDamagedError || e instanceof SnapshotFormatError || e instanceof SnapshotTooLargeError) {
    return e.message
  }
  if (e instanceof Error && e.name === 'SyncUserError') return e.message
  return 'Cloud backup didn’t work this time. It’ll try again automatically.'
}
