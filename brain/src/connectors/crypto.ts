/**
 * Connector secrets at rest: AES-256-GCM with env.SECRETS_KEY (64 hex chars). Each blob is base64(iv ‖ ciphertext)
 * and is bound to its connector id as additional data, so a blob copied onto another row fails to decrypt.
 */
import { BrainError } from '../contracts'

const keyCache = new Map<string, Promise<CryptoKey>>()

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim()
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new BrainError('internal', 'SECRETS_KEY must be 64 hex characters (32 bytes). Generate one with: openssl rand -hex 32')
  }
  const out = new Uint8Array(32)
  for (let i = 0; i < 32; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

function key(hex: string | undefined): Promise<CryptoKey> {
  if (!hex) throw new BrainError('internal', 'SECRETS_KEY is not set, so connector tokens cannot be stored safely')
  let k = keyCache.get(hex)
  if (!k) {
    k = crypto.subtle.importKey('raw', hexToBytes(hex), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
    keyCache.set(hex, k)
  }
  return k
}

const enc = new TextEncoder()
const dec = new TextDecoder()

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export async function encryptJson(secretsKey: string | undefined, value: unknown, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, await key(secretsKey), enc.encode(JSON.stringify(value))),
  )
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv, 0)
  out.set(ct, iv.length)
  return toBase64(out)
}

export async function decryptJson<T>(secretsKey: string | undefined, blob: string, aad: string): Promise<T> {
  const bytes = fromBase64(blob)
  if (bytes.length < 13) throw new BrainError('internal', 'stored connector secret is corrupt')
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: enc.encode(aad) },
      await key(secretsKey),
      bytes.subarray(12),
    )
    return JSON.parse(dec.decode(pt)) as T
  } catch (err) {
    if (err instanceof BrainError) throw err
    throw new BrainError('internal', 'could not decrypt the connector secret (was SECRETS_KEY changed?) — reconnect it')
  }
}

/** URL-safe random string for OAuth state, webhook secrets and pairing codes. */
export function randomToken(bytes = 24): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Constant-time string compare for webhook secrets. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
