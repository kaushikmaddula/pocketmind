/** Give short Markdown emphasis a second, visual cue without modifying any text. */
export type HighlightTone = 'point' | 'action' | 'caution'
export function highlightTone(phrase: string): HighlightTone | undefined {
  const text = phrase.trim()
  if (!text || text.length > 96 || text.includes('\n')) return
  if (/\b(?:risk[s]?|warning|caution|limit(?:ation)?s?|avoid|never|trade[- ]?off|blocked|danger|attention|deadline|do not|watch out)\b/i.test(text)) return 'caution'
  if (/\b(?:next steps?|actions?|to[- ]?do|start here|try this|recommend(?:ed|ation)?|decision|do this|first step|choose|enable|install|open|save|use|tap)\b/i.test(text)) return 'action'
  return 'point'
}

export const highlightColors = {
  dark: { point: '#bdc6ff', action: '#78e6c2', caution: '#ffd08a' },
  light: { point: '#4033af', action: '#00664e', caution: '#8b4400' },
} as const
