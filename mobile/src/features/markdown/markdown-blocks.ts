/* Ported unchanged from the v1 web app (src/features/chat/markdownBlocks.ts). */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/

export function isClosingFence(line: string, fence: string): boolean {
  const ch = fence[0] === '~' ? '~' : '`'
  return new RegExp(`^ {0,3}\\${ch}{${fence.length},}\\s*$`).test(line)
}

const MATH_RE = /(`+)[\s\S]*?\1|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)/g

/** Avoids turning escaped brackets like "\[1\]" into math. */
function looksLikeMath(s: string): boolean {
  return /[\\^_=+\-*/<>{}|]/.test(s) || (/\d/.test(s) && /[a-z]/i.test(s))
}

function convertProse(text: string): string {
  return text.replace(MATH_RE, (match: string, ticks?: string, display?: string, inline?: string, offset = 0) => {
    if (ticks) return match
    if (inline !== undefined) return `$${inline.trim()}$`
    if (display === undefined || !looksLikeMath(display)) return match
    const lineStart = text.lastIndexOf('\n', offset - 1) + 1
    const before = text.slice(lineStart, offset)
    const end = offset + match.length
    const lineEnd = text.indexOf('\n', end)
    const after = text.slice(end, lineEnd < 0 ? undefined : lineEnd)
    if (!before.trim() && !after.trim()) return `$$\n${before}${display.trim()}\n${before}$$`
    return `$$${display.trim()}$$`
  })
}

const CURRENCY_RE = /(`+)[\s\S]*?\1|(?<![\\$])\$(?=\d)/g

/** "$1.10 and $1.20" would otherwise parse as inline math; a dollar sign directly before a digit is treated as currency. */
export function escapeCurrency(text: string): string {
  if (!text.includes('$')) return text
  return text.replace(CURRENCY_RE, (match: string, ticks?: string) => (ticks ? match : '\\$'))
}

/** Rewrites \( \) and \[ \] delimiters (common in model output) to remark-math's $ / $$, leaving code alone. */
export function normalizeMath(text: string): string {
  if (!text.includes('\\[') && !text.includes('\\(')) return text
  const lines = text.split('\n')
  const out: string[] = []
  let prose: string[] = []
  let fence: string | null = null
  const flushProse = () => {
    if (prose.length) out.push(convertProse(prose.join('\n')))
    prose = []
  }
  for (const line of lines) {
    if (fence) {
      out.push(line)
      if (isClosingFence(line, fence)) fence = null
      continue
    }
    const open = FENCE_OPEN.exec(line)
    if (open) {
      flushProse()
      fence = open[1]!
      out.push(line)
      continue
    }
    prose.push(line)
  }
  flushProse()
  return out.join('\n')
}

const REFERENCE_DEFINITION = /^ {0,3}\[[^\]]+\]:/m

/**
 * Splits markdown into independently renderable top-level chunks so a streaming reply only re-parses its tail.
 * Cuts only at blank lines followed by an unindented line, outside code fences and $$ blocks.
 * Joining the result with "\n" gives back the input.
 */
export function splitMarkdownBlocks(text: string): string[] {
  if (REFERENCE_DEFINITION.test(text)) return [text]
  const lines = text.split('\n')
  const blocks: string[] = []
  let start = 0
  let fence: string | null = null
  let math = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (fence) {
      if (isClosingFence(line, fence)) fence = null
      continue
    }
    if (math) {
      if (line.trim() === '$$') math = false
      continue
    }
    const open = FENCE_OPEN.exec(line)
    if (open) {
      fence = open[1]!
      continue
    }
    if (line.trim() === '$$') {
      math = true
      continue
    }
    if (line.trim() !== '' || i === start) continue
    let next = i + 1
    while (next < lines.length && lines[next]!.trim() === '') next++
    if (next < lines.length && !/^\s/.test(lines[next]!)) {
      blocks.push(lines.slice(start, next).join('\n'))
      start = next
      i = next - 1
    }
  }
  if (start < lines.length) blocks.push(lines.slice(start).join('\n'))
  return blocks
}
