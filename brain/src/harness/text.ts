/** Small text helpers shared by the harness: normalising, secret detection, clipping, JSON extraction. */

export const MAX_MEMORY_CHARS = 300

/** Trims, collapses whitespace and caps at `max` characters. */
export function normalizeText(text: string, max = MAX_MEMORY_CHARS): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1).trimEnd()}…`
}

/** Comparison key for exact-duplicate detection: case-, punctuation- and whitespace-insensitive. */
export function textKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(?:the )?(?:user|owner)(?: s)? /, '')
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(?:sk|pk|rk)-[\w-]{8,}/i,
  /\bxai-[\w-]{8,}/i,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abpr])[_-][\w-]{10,}/i,
  /\bAKIA[0-9A-Z]{12,}/,
  /\bAIza[\w-]{20,}/,
  /\beyJ[\w-]{8,}\.[\w-]{8,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  // long digit runs: card, bank account, Aadhaar/PAN-like ids, phone numbers
  /(?:\d[\s-]?){8,}\d/,
  // PAN card format
  /\b[A-Z]{5}\d{4}[A-Z]\b/,
  // opaque tokens mixing upper/lower case and digits
  /\b(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{24,}\b/,
  /\b(?:password|passwd|passcode|passphrase|pin|otp|cvv|cvc|ssn|upi pin|seed phrase|recovery (?:phrase|code)|security code)\b\s*(?:is|was|=|:)/i,
]

/** True for text that looks like a credential or sensitive identifier. Such text is never stored as memory. */
export function looksSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text))
}

/** Keeps the start and the end of long text (the end of an answer often holds the conclusion). */
export function clip(text: string, max: number): string {
  const t = text.trim()
  if (t.length <= max) return t
  const head = Math.floor(max * 0.7)
  return `${t.slice(0, head).trimEnd()}\n[…]\n${t.slice(t.length - (max - head)).trimStart()}`
}

/** Rough token estimate (≈3.6 chars per token for English/Markdown; errs high for safety). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.6)
}

/** Strips <think> blocks that some models put in plain completions. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

/** Pulls the outermost JSON object out of a model reply, tolerating code fences, think tags and chatter. */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = stripThinking(raw).replace(/```[a-z]*/gi, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  const body = text.slice(start, end + 1)
  for (const candidate of [body, body.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      const value: unknown = JSON.parse(candidate)
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
      return null
    } catch {
      // try the repaired candidate next
    }
  }
  return null
}

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export const asString = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

export function asBool(v: unknown, fallback = false): boolean {
  if (typeof v === 'boolean') return v
  if (v === 'true') return true
  if (v === 'false') return false
  return fallback
}

/** Lower-cased words of 3+ letters minus stop words, for keyword fallbacks when embeddings are unavailable. */
export function keywords(text: string): Set<string> {
  const out = new Set<string>()
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length >= 3 && !STOP_WORDS.has(w)) out.add(w)
  }
  return out
}

const STOP_WORDS = new Set(
  'the and for with that this from have has had are was were you your yours what which when where who whom why how can could should would will shall may might must not but any all our out about into over under than then them they their there here its it’s it\'s just also very really some more most such only own same too off yes now get got make made like want need does did doing done been being his her him she he me my mine i’m i\'m i\'ve let lets tell give know think one two use using used'.split(
    ' ',
  ),
)
