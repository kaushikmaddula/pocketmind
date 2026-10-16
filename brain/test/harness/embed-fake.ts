/**
 * Deterministic stand-in for bge-m3 (no Node or Workers APIs, so both test runtimes can use it): a hashed bag of
 * lightly stemmed words plus a constant component, so unrelated texts score around 0.3–0.4 and texts sharing words
 * score higher, mimicking bge-m3's compressed range.
 */
const DIMS = 1024

function hash(word: string): number {
  let h = 2166136261
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619)
  return Math.abs(h) % DIMS
}

export function fakeEmbed(text: string): Float32Array {
  const v = new Float32Array(DIMS)
  v[0] = 1.2
  for (const w of text.toLowerCase().split(/[^a-z0-9₹]+/)) {
    if (w.length < 3) continue
    const stem = w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w
    v[1 + (hash(stem) % (DIMS - 1))]! += 1
  }
  return v
}
