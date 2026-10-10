export type Bytes = Uint8Array<ArrayBuffer>

export const ENVELOPE_VERSION = 1
const IV_BYTES = 12
const TAG_BYTES = 16
export const ENVELOPE_OVERHEAD = 1 + IV_BYTES + TAG_BYTES
export const PBKDF2_ITERATIONS = 210_000

export interface SyncIdentity {
  /** 32 hex chars; names the cloud namespace */
  syncId: string
  /** 64 hex chars; the server keeps only its SHA-256 */
  writeKey: string
  /** AES-GCM-256, never extractable */
  encKey: CryptoKey
}

export class SyncCryptoError extends Error {
  constructor(message = 'This backup can’t be decrypted with this code.') {
    super(message)
    this.name = 'SyncCryptoError'
  }
}

const encoder = new TextEncoder()
export const utf8 = (s: string): Bytes => encoder.encode(s) as Bytes
export const fromUtf8 = (b: Uint8Array): string => new TextDecoder().decode(b)

export function toHex(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += b.toString(16).padStart(2, '0')
  return s
}

export async function sha256Hex(data: string | Bytes): Promise<string> {
  const bytes = typeof data === 'string' ? utf8(data) : data
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
}

/** The cheap half of `deriveIdentity` (no PBKDF2), for looking up local state. */
export async function syncIdFor(code: string): Promise<string> {
  return (await sha256Hex(`pm-id|${code}`)).slice(0, 32)
}

/** Derivations are binding: changing any string here orphans every existing backup. */
export async function deriveIdentity(code: string, iterations = PBKDF2_ITERATIONS): Promise<SyncIdentity> {
  const syncId = await syncIdFor(code)
  const writeKey = await sha256Hex(`pm-write|${code}`)
  const material = await crypto.subtle.importKey('raw', utf8(code), 'PBKDF2', false, ['deriveKey'])
  const encKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: utf8(`pocketmind-sync-v1|${syncId}`), iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  return { syncId, writeKey, encKey }
}

/** `[version][12-byte IV][AES-GCM ciphertext+tag]`. `aad` binds the ciphertext to its slot (name, part, push). */
export async function seal(key: CryptoKey, plaintext: Bytes, aad: string): Promise<Bytes> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad) }, key, plaintext))
  const out = new Uint8Array(1 + IV_BYTES + ct.length)
  out[0] = ENVELOPE_VERSION
  out.set(iv, 1)
  out.set(ct, 1 + IV_BYTES)
  return out
}

export async function unseal(key: CryptoKey, envelope: Bytes, aad: string): Promise<Bytes> {
  if (envelope.length < ENVELOPE_OVERHEAD || envelope[0] !== ENVELOPE_VERSION) throw new SyncCryptoError('This backup is damaged or from a newer version.')
  try {
    const iv = envelope.slice(1, 1 + IV_BYTES)
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad) }, key, envelope.subarray(1 + IV_BYTES))
    return new Uint8Array(pt)
  } catch {
    throw new SyncCryptoError()
  }
}

async function pipe(bytes: Bytes, transform: CompressionStream | DecompressionStream): Promise<Bytes> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
  const reader = source.pipeThrough(transform as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  const chunks: Uint8Array[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
  }
  return concatBytes(chunks)
}

export const gzip = (bytes: Bytes) => pipe(bytes, new CompressionStream('gzip'))
export const gunzip = (bytes: Bytes) => pipe(bytes, new DecompressionStream('gzip'))

export function concatBytes(chunks: Uint8Array[]): Bytes {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

export function randomHex(bytes = 8): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)))
}
