/** Crockford base32: no I, L, O, U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CODE_LENGTH = 26

/** 26 random base32 chars = 130 bits (≥ 128) from the platform CSPRNG. Canonical form, no dashes. */
export function generateRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(17))
  let bits = 0
  let acc = 0
  let out = ''
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    while (bits >= 5 && out.length < CODE_LENGTH) {
      bits -= 5
      out += ALPHABET[(acc >> bits) & 31]
    }
    acc &= (1 << bits) - 1
  }
  return out
}

/**
 * Accepts what a person might type or paste: any case, spaces/dashes, and the usual Crockford
 * look-alikes (O→0, I/L→1). Returns the canonical code, or null when it can't be one.
 */
export function normalizeRecoveryCode(input: string): string | null {
  const cleaned = input
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  if (cleaned.length !== CODE_LENGTH) return null
  for (const ch of cleaned) if (!ALPHABET.includes(ch)) return null
  return cleaned
}

/** "7KQ2-M9XA-…-QZ": groups of four for reading aloud and typing. */
export function formatRecoveryCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code
}
