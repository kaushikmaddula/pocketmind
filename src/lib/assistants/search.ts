import type { SavedPrompt } from '@/lib/types'

/** Lowercase, accents stripped, whitespace collapsed. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface Query {
  text: string
  words: string[]
  /** the whole query at the start of a word */
  wordStart: RegExp
}

/** Lower is better; undefined = no match. Title-only matches (0–2) always beat matches that need the body (3). */
function score(prompt: SavedPrompt, q: Query): number | undefined {
  const title = fold(prompt.title)
  if (title.startsWith(q.text)) return 0
  if (q.wordStart.test(title)) return 1
  if (q.words.every((w) => title.includes(w))) return 2
  const all = `${title} ${fold(prompt.text)}`
  if (q.words.every((w) => all.includes(w))) return 3
  return undefined
}

/** Filters and ranks prompts for the "/" menu. An empty query returns every prompt in its original order. */
export function searchPrompts(prompts: readonly SavedPrompt[], query: string): SavedPrompt[] {
  const text = fold(query)
  if (!text) return [...prompts]
  const q: Query = { text, words: text.split(' '), wordStart: new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(text)}`, 'u') }
  const hits: { prompt: SavedPrompt; score: number; index: number }[] = []
  prompts.forEach((prompt, index) => {
    const s = score(prompt, q)
    if (s !== undefined) hits.push({ prompt, score: s, index })
  })
  return hits.sort((a, b) => a.score - b.score || a.index - b.index).map((h) => h.prompt)
}
