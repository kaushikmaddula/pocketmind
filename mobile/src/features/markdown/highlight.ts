/**
 * Syntax highlighting with lowlight (highlight.js grammars), flattened to coloured spans for <Text>.
 * Class → colour mapping mirrors v1's markdown.css. Unknown languages stay plain (v1: detect: false).
 */
import { common, createLowlight } from 'lowlight'
import type { Palette } from '@/theme'

const lowlight = createLowlight(common)

const ALIASES: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', sh: 'bash', shell: 'bash', zsh: 'bash', py: 'python', yml: 'yaml', md: 'markdown', html: 'xml', rb: 'ruby', rs: 'rust', kt: 'kotlin', 'c++': 'cpp', cs: 'csharp', jsonc: 'json' }

export interface Span {
  text: string
  color?: string
  bg?: string
  italic?: boolean
  bold?: boolean
}

interface HastNode {
  type: string
  value?: string
  properties?: { className?: string[] | string }
  children?: HastNode[]
}

function styleFor(classes: string[], hl: Palette['hl']): Omit<Span, 'text'> {
  const has = (...names: string[]) => names.some((n) => classes.includes(n))
  if (has('hljs-comment', 'hljs-quote')) return { color: hl.comment, italic: true }
  if (has('hljs-keyword', 'hljs-selector-tag', 'hljs-doctag', 'hljs-template-tag')) return { color: hl.keyword }
  if (has('hljs-string', 'hljs-regexp', 'hljs-char')) return { color: hl.string }
  if (has('hljs-number', 'hljs-literal', 'hljs-attr', 'hljs-attribute', 'hljs-property', 'hljs-operator', 'hljs-selector-attr', 'hljs-selector-pseudo')) return { color: hl.number }
  if (has('hljs-section')) return { color: hl.title, bold: true }
  if (has('hljs-title')) return { color: hl.title }
  if (has('hljs-type', 'hljs-built_in', 'hljs-variable', 'hljs-template-variable', 'hljs-symbol', 'hljs-bullet', 'hljs-link')) return { color: hl.type }
  if (has('hljs-tag', 'hljs-name', 'hljs-selector-id', 'hljs-selector-class', 'hljs-meta')) return { color: hl.tag }
  if (has('hljs-addition')) return { color: hl.addFg, bg: hl.addBg }
  if (has('hljs-deletion')) return { color: hl.delFg, bg: hl.delBg }
  if (has('hljs-emphasis')) return { italic: true }
  if (has('hljs-strong')) return { bold: true }
  return {}
}

export function highlight(code: string, language: string | undefined, hl: Palette['hl']): Span[] {
  const lang = language ? (ALIASES[language.toLowerCase()] ?? language.toLowerCase()) : ''
  if (!lang) return [{ text: code }]
  let tree: HastNode
  try {
    tree = lowlight.highlight(lang, code) as unknown as HastNode
  } catch {
    return [{ text: code }]
  }
  const out: Span[] = []
  const walk = (node: HastNode, inherited: Omit<Span, 'text'>) => {
    if (node.type === 'text') {
      if (node.value) out.push({ text: node.value, ...inherited })
      return
    }
    const cls = node.properties?.className
    const classes = Array.isArray(cls) ? cls : typeof cls === 'string' ? cls.split(' ') : []
    const own = classes.length ? styleFor(classes, hl) : {}
    const style = { ...inherited, ...own }
    node.children?.forEach((child) => walk(child, style))
  }
  walk(tree, {})
  // merge neighbours with the same style to keep the Text tree small
  const merged: Span[] = []
  for (const s of out) {
    const last = merged[merged.length - 1]
    if (last && last.color === s.color && last.bg === s.bg && last.italic === s.italic && last.bold === s.bold) last.text += s.text
    else merged.push({ ...s })
  }
  return merged
}
