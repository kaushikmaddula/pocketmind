import { describe, expect, it } from 'vitest'
import { SyncHttpError } from '../api'
import { SyncCryptoError } from '../crypto'
import { friendlySyncError, isTransient, REGISTRATION_SETTLE_MS } from '../errors'
import { SnapshotTooLargeError } from '../parts'

describe('sync errors', () => {
  it('turns failures into short, actionable sentences', () => {
    expect(friendlySyncError(new SyncHttpError('offline'))).toMatch(/offline/)
    expect(friendlySyncError(new SyncHttpError('unknown_id', 404))).toBe('No backup found for this code.')
    expect(friendlySyncError(new SyncHttpError('registry_full', 403))).toMatch(/3 recovery codes/)
    expect(friendlySyncError(new SyncHttpError('suspended', 503))).toMatch(/free monthly limit/)
    expect(friendlySyncError(new SyncCryptoError())).toMatch(/can’t be decrypted/)
    expect(friendlySyncError(new SnapshotTooLargeError())).toMatch(/too large/)
    expect(friendlySyncError(new TypeError('x is undefined'))).toMatch(/try again automatically/)
  })

  it('stays quiet about problems that retries fix', () => {
    const now = 1_000_000_000
    expect(isTransient(new SyncHttpError('offline'), undefined, now)).toBe(true)
    expect(isTransient(new SyncHttpError('rate_limited', 429), undefined, now)).toBe(true)
    expect(isTransient(new SyncHttpError('unknown_id', 404), now - 1000, now)).toBe(true)
    expect(isTransient(new SyncHttpError('unknown_id', 404), now - REGISTRATION_SETTLE_MS, now)).toBe(false)
    expect(isTransient(new SyncHttpError('forbidden', 403), now, now)).toBe(false)
    expect(isTransient(new Error('boom'), now, now)).toBe(false)
  })
})
