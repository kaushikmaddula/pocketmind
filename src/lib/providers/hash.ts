function fnv32(input: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** 64-bit (two seeded FNV-1a 32 passes) hex digest. One-way; used to fingerprint keys without storing them. */
export function fnv1a(input: string): string {
  const a = fnv32(input, 0x811c9dc5)
  const b = fnv32(input, 0x01234567 ^ a)
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}
