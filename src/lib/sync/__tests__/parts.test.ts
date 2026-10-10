import { describe, expect, it } from 'vitest'
import { sha256Hex } from '../crypto'
import {
  attKeyFor,
  attNames,
  extraSlot,
  frameHead,
  HEAD_CAPACITY,
  MAX_OBJECT_BYTES,
  MAX_SNAPSHOT_PARTS,
  PART_CAPACITY,
  parseHead,
  SnapshotDamagedError,
  splitBytes,
  splitSnapshot,
  SnapshotTooLargeError,
  type SnapshotHeader,
} from '../parts'

const header: SnapshotHeader = {
  v: 1,
  parts: 2,
  updatedAt: 1760000000000,
  deviceId: 'dev-1',
  pushId: 'abcd',
  bank: 1,
  size: 123,
  month: '2026-10',
  puts: 42,
  appVersion: '1.2.1',
}

describe('splitting', () => {
  it('keeps every chunk within its cap and loses nothing', () => {
    const bytes = new Uint8Array(25).map((_, i) => i)
    const chunks = splitBytes(bytes, 7, 5)
    expect(chunks.map((c) => c.length)).toEqual([7, 5, 5, 5, 3])
    expect(new Uint8Array(chunks.flatMap((c) => [...c]))).toEqual(bytes)
    expect(splitBytes(new Uint8Array(), 7, 5)).toEqual([new Uint8Array()])
    expect(splitBytes(new Uint8Array(7), 7, 5)).toHaveLength(1)
  })

  it('sizes snapshot parts so each encrypted object stays ≤ 3.5 MB', () => {
    expect(HEAD_CAPACITY).toBeLessThan(PART_CAPACITY)
    expect(PART_CAPACITY + 29).toBe(MAX_OBJECT_BYTES)
    const chunks = splitSnapshot(new Uint8Array(HEAD_CAPACITY + PART_CAPACITY + 1))
    expect(chunks.map((c) => c.length)).toEqual([HEAD_CAPACITY, PART_CAPACITY, 1])
    expect(() => splitSnapshot(new Uint8Array(HEAD_CAPACITY + PART_CAPACITY * (MAX_SNAPSHOT_PARTS - 1) + 1))).toThrow(SnapshotTooLargeError)
  })

  it('alternates extra parts between two banks of slots 1–7 and 8–14', () => {
    expect([1, 2, 7].map((i) => extraSlot(0, i))).toEqual([1, 2, 7])
    expect([1, 2, 7].map((i) => extraSlot(1, i))).toEqual([8, 9, 14])
  })
})

describe('part 0 framing', () => {
  it('round-trips the header and the first chunk', () => {
    const chunk = new Uint8Array([9, 8, 7])
    const { header: h, chunk0 } = parseHead(frameHead(header, chunk))
    expect(h).toEqual(header)
    expect(chunk0).toEqual(chunk)
  })

  it('reports damage instead of throwing random errors', () => {
    expect(() => parseHead(new Uint8Array([0, 0]))).toThrow(SnapshotDamagedError)
    expect(() => parseHead(new Uint8Array([0, 0, 0, 99, 1]))).toThrow(SnapshotDamagedError)
    const bad = frameHead({ ...header, parts: 0 }, new Uint8Array())
    expect(() => parseHead(bad)).toThrow(SnapshotDamagedError)
    const junk = new Uint8Array([0, 0, 0, 3, 120, 121, 122])
    expect(() => parseHead(junk)).toThrow(SnapshotDamagedError)
  })
})

describe('attachment names', () => {
  it('uses UUIDs as-is with -n suffixes, and hashes anything else', async () => {
    const uuid = '0b6b8c1e-5b8e-4b7a-9d55-2f0d1c3a9e11'
    expect(await attKeyFor(uuid, sha256Hex)).toBe(uuid)
    expect(attNames(uuid, 3)).toEqual([`att/${uuid}`, `att/${uuid}-1`, `att/${uuid}-2`])
    const odd = await attKeyFor('weird id/../x', sha256Hex)
    expect(odd).toMatch(/^[0-9a-f]{32}$/)
    for (const name of attNames(odd, 12)) expect(name).toMatch(/^att\/[A-Za-z0-9_-]{1,64}$/)
  })
})
