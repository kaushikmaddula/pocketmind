import { ENVELOPE_OVERHEAD, fromUtf8, utf8, type Bytes } from './crypto'

/** Every uploaded object (after encryption) stays at or below this; the server accepts up to 4 MB. */
export const MAX_OBJECT_BYTES = 3.5 * 1024 * 1024
/** room kept in part 0 for the framed header */
const HEADER_RESERVE = 1024
export const HEAD_CAPACITY = MAX_OBJECT_BYTES - ENVELOPE_OVERHEAD - 4 - HEADER_RESERVE
export const PART_CAPACITY = MAX_OBJECT_BYTES - ENVELOPE_OVERHEAD

/**
 * Extra snapshot parts alternate between two banks of slots (1–7 and 8–14), so a push that dies halfway
 * never overwrites the parts the current part 0 still points at.
 */
export const BANK_SIZE = 7
export const MAX_SNAPSHOT_PARTS = 1 + BANK_SIZE

export interface SnapshotHeader {
  v: 1
  /** number of parts including part 0 */
  parts: number
  /** ms epoch of the push */
  updatedAt: number
  deviceId: string
  /** random per push; binds the extra parts to this part 0 */
  pushId: string
  bank: 0 | 1
  /** total compressed snapshot bytes */
  size: number
  /** the pushing device's write count for `month` (local YYYY-MM), so a fresh install inherits it */
  month: string
  puts: number
  appVersion: string
}

/** The cloud copy can't be read back (truncated, mismatched parts). This device may overwrite it. */
export class SnapshotDamagedError extends Error {
  constructor(message = 'The cloud backup is damaged.') {
    super(message)
    this.name = 'SnapshotDamagedError'
  }
}

export class SnapshotTooLargeError extends Error {
  constructor() {
    super('Your backup has grown too large to upload.')
    this.name = 'SnapshotTooLargeError'
  }
}

/** Splits into one chunk of ≤ firstCap followed by chunks of ≤ restCap. Always returns at least one chunk. */
export function splitBytes(bytes: Bytes, firstCap: number, restCap: number): Bytes[] {
  const chunks: Bytes[] = [bytes.slice(0, firstCap)]
  for (let at = firstCap; at < bytes.length; at += restCap) chunks.push(bytes.slice(at, at + restCap))
  return chunks
}

export function splitSnapshot(gz: Bytes): Bytes[] {
  const chunks = splitBytes(gz, HEAD_CAPACITY, PART_CAPACITY)
  if (chunks.length > MAX_SNAPSHOT_PARTS) throw new SnapshotTooLargeError()
  return chunks
}

/** Object slot (`snapshot.<n>`) of extra part `index` (≥ 1) in `bank`. */
export function extraSlot(bank: 0 | 1, index: number): number {
  return 1 + bank * BANK_SIZE + (index - 1)
}

/** Part 0 plaintext: `[u32 header length][header JSON][first chunk]`. */
export function frameHead(header: SnapshotHeader, chunk0: Bytes): Bytes {
  const head = utf8(JSON.stringify(header))
  if (head.length > HEADER_RESERVE) throw new Error('snapshot header too large')
  const out = new Uint8Array(4 + head.length + chunk0.length)
  new DataView(out.buffer).setUint32(0, head.length)
  out.set(head, 4)
  out.set(chunk0, 4 + head.length)
  return out
}

export function parseHead(bytes: Bytes): { header: SnapshotHeader; chunk0: Bytes } {
  if (bytes.length < 4) throw new SnapshotDamagedError()
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  if (4 + len > bytes.length) throw new SnapshotDamagedError()
  let header: unknown
  try {
    header = JSON.parse(fromUtf8(bytes.subarray(4, 4 + len)))
  } catch {
    throw new SnapshotDamagedError()
  }
  if (!isHeader(header)) throw new SnapshotDamagedError()
  return { header, chunk0: bytes.slice(4 + len) }
}

function isHeader(v: unknown): v is SnapshotHeader {
  if (typeof v !== 'object' || v === null) return false
  const h = v as Record<string, unknown>
  return (
    h.v === 1 &&
    typeof h.parts === 'number' &&
    h.parts >= 1 &&
    h.parts <= MAX_SNAPSHOT_PARTS &&
    typeof h.updatedAt === 'number' &&
    typeof h.deviceId === 'string' &&
    typeof h.pushId === 'string' &&
    (h.bank === 0 || h.bank === 1) &&
    typeof h.size === 'number' &&
    typeof h.month === 'string' &&
    typeof h.puts === 'number'
  )
}

export const headAad = (syncId: string) => `pm1|${syncId}|snapshot.0`
export const partAad = (syncId: string, slot: number, pushId: string, index: number, parts: number) =>
  `pm1|${syncId}|snapshot.${slot}|${pushId}|${index}/${parts}`
export const attAad = (syncId: string, name: string, index: number, parts: number) => `pm1|${syncId}|${name}|${index}/${parts}`

/** Object names for an attachment's parts: `att/<key>`, `att/<key>-1`, … */
export function attNames(key: string, parts: number): string[] {
  return Array.from({ length: parts }, (_, i) => (i === 0 ? `att/${key}` : `att/${key}-${i}`))
}

/** Attachment ids are UUIDs; anything else is hashed into a name the server accepts. */
export function attKeyFor(id: string, hashHex: (s: string) => Promise<string>): Promise<string> {
  return /^[A-Za-z0-9_]{1,24}$|^[0-9a-f-]{36}$/i.test(id) ? Promise.resolve(id) : hashHex(`pm-att|${id}`).then((h) => h.slice(0, 32))
}
