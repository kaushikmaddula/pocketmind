// @vitest-environment node
import { createHash, pbkdf2Sync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CODE_LENGTH, formatRecoveryCode, generateRecoveryCode, normalizeRecoveryCode } from '../code'
import { deriveIdentity, fromUtf8, gunzip, gzip, PBKDF2_ITERATIONS, seal, SyncCryptoError, unseal, utf8 } from '../crypto'

const CODE = '7KQ2M9XAB3CDEFGHJKMNPQRSTV'

describe('recovery code', () => {
  it('generates 26 Crockford base32 chars with fresh randomness', () => {
    const codes = new Set(Array.from({ length: 50 }, generateRecoveryCode))
    expect(codes.size).toBe(50)
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
  })

  it('formats in groups of four and normalizes what people type', () => {
    expect(formatRecoveryCode(CODE)).toBe('7KQ2-M9XA-B3CD-EFGH-JKMN-PQRS-TV')
    expect(normalizeRecoveryCode('7kq2-m9xa-b3cd-efgh-jkmn-pqrs-tv')).toBe(CODE)
    expect(normalizeRecoveryCode(' 7KQ2 M9XA B3CD EFGH JKMN PQRS TV ')).toBe(CODE)
    // Crockford look-alikes
    expect(normalizeRecoveryCode('O'.repeat(CODE_LENGTH))).toBe('0'.repeat(CODE_LENGTH))
    expect(normalizeRecoveryCode('il'.repeat(13))).toBe('1'.repeat(CODE_LENGTH))
    expect(normalizeRecoveryCode(CODE.slice(1))).toBeNull()
    expect(normalizeRecoveryCode(`${CODE.slice(1)}U`)).toBeNull()
    expect(normalizeRecoveryCode('')).toBeNull()
  })
})

describe('deriveIdentity', () => {
  it('derives the documented sync id and write key', async () => {
    const id = await deriveIdentity(CODE)
    const sha = (s: string) => createHash('sha256').update(s).digest('hex')
    expect(id.syncId).toBe(sha(`pm-id|${CODE}`).slice(0, 32))
    expect(id.writeKey).toBe(sha(`pm-write|${CODE}`))
    expect(id.syncId).toMatch(/^[0-9a-f]{32}$/)
    expect(id.writeKey).toMatch(/^[0-9a-f]{64}$/)
    expect(id.encKey.extractable).toBe(false)
    expect(id.encKey.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 })
  })

  it('uses PBKDF2-SHA256 (210k, salted with the sync id) for the AES-GCM key', async () => {
    const id = await deriveIdentity(CODE)
    const raw = pbkdf2Sync(CODE, `pocketmind-sync-v1|${id.syncId}`, PBKDF2_ITERATIONS, 32, 'sha256')
    const independent = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt', 'encrypt'])
    const envelope = await seal(id.encKey, utf8('hello'), 'aad')
    expect(fromUtf8(await unseal(independent, envelope, 'aad'))).toBe('hello')
  })

  it('gives different codes unrelated identities', async () => {
    const a = await deriveIdentity(CODE, 1000)
    const b = await deriveIdentity(`${CODE.slice(0, -1)}W`, 1000)
    expect(a.syncId).not.toBe(b.syncId)
    expect(a.writeKey).not.toBe(b.writeKey)
    const envelope = await seal(a.encKey, utf8('secret'), 'x')
    await expect(unseal(b.encKey, envelope, 'x')).rejects.toBeInstanceOf(SyncCryptoError)
  })
})

describe('seal / unseal', () => {
  it('round-trips as [version][12-byte IV][ciphertext+tag] with a fresh IV each time', async () => {
    const { encKey } = await deriveIdentity(CODE, 1000)
    const plain = utf8('{"a":1}')
    const a = await seal(encKey, plain, 'pm1|id|snapshot.0')
    const b = await seal(encKey, plain, 'pm1|id|snapshot.0')
    expect(a[0]).toBe(1)
    expect(a.length).toBe(1 + 12 + plain.length + 16)
    expect(a.slice(1, 13)).not.toEqual(b.slice(1, 13))
    expect(fromUtf8(await unseal(encKey, a, 'pm1|id|snapshot.0'))).toBe('{"a":1}')
  })

  it('fails on a different slot (AAD), tampering, or an unknown version', async () => {
    const { encKey } = await deriveIdentity(CODE, 1000)
    const env = await seal(encKey, utf8('data'), 'slot-a')
    await expect(unseal(encKey, env, 'slot-b')).rejects.toBeInstanceOf(SyncCryptoError)
    const tampered = env.slice()
    tampered[tampered.length - 1]! ^= 1
    await expect(unseal(encKey, tampered, 'slot-a')).rejects.toBeInstanceOf(SyncCryptoError)
    const future = env.slice()
    future[0] = 2
    await expect(unseal(encKey, future, 'slot-a')).rejects.toBeInstanceOf(SyncCryptoError)
    await expect(unseal(encKey, env.slice(0, 10), 'slot-a')).rejects.toBeInstanceOf(SyncCryptoError)
  })
})

it('gzip round-trips and compresses text', async () => {
  const text = utf8('PocketMind '.repeat(5000))
  const gz = await gzip(text)
  expect(gz.length).toBeLessThan(text.length / 10)
  expect(await gunzip(gz)).toEqual(text)
  expect(await gunzip(await gzip(new Uint8Array()))).toEqual(new Uint8Array())
})
