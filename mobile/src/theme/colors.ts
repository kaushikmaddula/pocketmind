/**
 * PocketMind design tokens, ported 1:1 from the v1 web app (`src/index.css`, `markdown.css`).
 * Dark is the default look; light mirrors it. Keep both in sync when adding a token.
 */
export interface Palette {
  bg: string
  surface: string
  surface2: string
  border: string
  text: string
  muted: string
  accent: string
  accentFg: string
  danger: string
  success: string
  overlay: string
  /** code/syntax colours (GitHub-like, as in v1 markdown.css) */
  hl: {
    comment: string
    keyword: string
    string: string
    number: string
    title: string
    type: string
    tag: string
    addFg: string
    addBg: string
    delFg: string
    delBg: string
  }
}

export const dark: Palette = {
  bg: '#212121',
  surface: '#2f2f2f',
  surface2: '#3a3a3a',
  border: '#3c3c3c',
  text: '#ececec',
  muted: '#a4a4a4',
  accent: '#8e9cff',
  accentFg: '#111111',
  danger: '#ff7a7a',
  success: '#4ade80',
  overlay: 'rgba(0,0,0,0.6)',
  hl: {
    comment: '#8b949e',
    keyword: '#ff7b72',
    string: '#a5d6ff',
    number: '#79c0ff',
    title: '#d2a8ff',
    type: '#ffa657',
    tag: '#7ee787',
    addFg: '#aff5b4',
    addBg: 'rgba(46,160,67,0.18)',
    delFg: '#ffdcd7',
    delBg: 'rgba(248,81,73,0.18)',
  },
}

export const light: Palette = {
  bg: '#ffffff',
  surface: '#f4f4f4',
  surface2: '#e8e8e8',
  border: '#e3e3e3',
  text: '#0d0d0d',
  muted: '#6a6a6a',
  accent: '#4f46e5',
  accentFg: '#ffffff',
  danger: '#dc2626',
  success: '#16a34a',
  overlay: 'rgba(0,0,0,0.35)',
  hl: {
    comment: '#6e7781',
    keyword: '#cf222e',
    string: '#0a3069',
    number: '#0550ae',
    title: '#8250df',
    type: '#953800',
    tag: '#116329',
    addFg: '#116329',
    addBg: '#dafbe1',
    delFg: '#82071e',
    delBg: '#ffebe9',
  },
}

/** `rgba()` of a hex colour, for v1's `text/6`-style tints. */
export function alpha(hex: string, a: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

export const fonts = {
  mono: 'Menlo',
}

/** v1 radii: inputs/buttons 12, list groups 16, bubbles 22, composer 28. */
export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  composer: 28,
}
