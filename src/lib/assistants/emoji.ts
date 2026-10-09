export const DEFAULT_EMOJI = '🤖'

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined

/** User-perceived characters ("🧑‍💻" is one), ignoring whitespace. */
export function graphemes(text: string): string[] {
  const parts = segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text)
  return parts.filter((g) => g.trim())
}

export function firstGrapheme(text: string): string {
  return graphemes(text)[0] ?? ''
}

/** For a single-emoji field: keeps one grapheme, preferring the one just typed over the previous value. */
export function pickEmoji(next: string, prev: string): string {
  const parts = graphemes(next)
  return parts.find((g) => g !== prev) ?? parts[0] ?? ''
}
