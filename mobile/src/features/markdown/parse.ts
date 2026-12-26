/**
 * Markdown → tokens for the native renderer (marked's GFM lexer + `$…$` / `$$…$$` math, matching v1's
 * remark-math behaviour after the same currency/delimiter normalisation).
 */
import { Marked, type Token, type TokenizerExtension } from 'marked'
import { healPartialMarkdown } from './heal-markdown'
import { escapeCurrency, normalizeMath } from './markdown-blocks'

export interface MathToken {
  type: 'math' | 'inlineMath'
  raw: string
  text: string
}

const blockMath: TokenizerExtension = {
  name: 'math',
  level: 'block',
  start(src) {
    const i = src.indexOf('$$')
    return i === -1 ? undefined : i
  },
  tokenizer(src) {
    const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src)
    if (m) return { type: 'math', raw: m[0], text: m[1]!.trim() }
    return undefined
  },
}

const inlineMath: TokenizerExtension = {
  name: 'inlineMath',
  level: 'inline',
  start(src) {
    const i = src.search(/(?<!\\)\$/)
    return i === -1 ? undefined : i
  },
  tokenizer(src) {
    // $$x$$ inside a paragraph renders inline too
    const display = /^\$\$((?:\\.|[^$])+?)\$\$/.exec(src)
    if (display) return { type: 'inlineMath', raw: display[0], text: display[1]!.trim() }
    const m = /^\$(?![\s$])((?:\\.|[^\\$\n])+?)(?<![\s\\])\$(?!\d)/.exec(src)
    if (m) return { type: 'inlineMath', raw: m[0], text: m[1]! }
    return undefined
  },
}

const marked = new Marked({ gfm: true, breaks: false, extensions: [blockMath, inlineMath] })

/** Lex model output. While streaming, the half-received tail is healed so it doesn't flash raw syntax. */
export function parseMarkdown(text: string, streaming = false): Token[] {
  const source = normalizeMath(escapeCurrency(streaming ? healPartialMarkdown(text) : text))
  try {
    return marked.lexer(source)
  } catch {
    return [{ type: 'paragraph', raw: source, text: source, tokens: [{ type: 'text', raw: source, text: source }] }]
  }
}

/** Plain text of tokens (for accessibility labels and copy). */
export function tokensText(tokens: Token[] | undefined): string {
  if (!tokens) return ''
  return tokens
    .map((t) => {
      if ('tokens' in t && Array.isArray(t.tokens) && t.tokens.length) return tokensText(t.tokens as Token[])
      if (t.type === 'br') return '\n'
      return 'text' in t && typeof t.text === 'string' ? t.text : ''
    })
    .join('')
}
