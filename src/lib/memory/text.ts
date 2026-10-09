export const MAX_MEMORY_CHARS = 280

/** Trims, collapses whitespace and caps at MAX_MEMORY_CHARS. */
export function normalizeMemoryText(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= MAX_MEMORY_CHARS) return clean
  return `${clean.slice(0, MAX_MEMORY_CHARS - 1).trimEnd()}…`
}

/** Comparison key for duplicate detection: case-, punctuation- and whitespace-insensitive. */
export function memoryKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(?:the )?user(?: s)? /, '')
}

export function isDuplicateOf(text: string, existing: Iterable<string>): boolean {
  const key = memoryKey(text)
  for (const other of existing) {
    if (key ? memoryKey(other) === key : other === text) return true
  }
  return false
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(?:sk|pk|rk)-[\w-]{8,}/i,
  /\bxai-[\w-]{8,}/i,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abpr])[_-][\w-]{10,}/i,
  /\bAKIA[0-9A-Z]{12,}/,
  /\bAIza[\w-]{20,}/,
  /\beyJ[\w-]{8,}\.[\w-]{8,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  // long digit runs: card, account, ID and phone numbers
  /(?:\d[\s-]?){8,}\d/,
  // opaque tokens mixing upper/lower case and digits
  /\b(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{24,}\b/,
  /\b(?:password|passwd|passcode|passphrase|pin|otp|cvv|cvc|ssn|seed phrase|recovery phrase|security code)\b\s*(?:is|was|=|:)/i,
]

export function looksSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text))
}

export function clip(text: string, max: number): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}
