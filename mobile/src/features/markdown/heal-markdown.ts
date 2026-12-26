/* Ported unchanged from the v1 web app (src/features/chat/healMarkdown.ts). */
import { isClosingFence } from './markdown-blocks'

/*
 * Mid-stream markdown is often cut inside a construct ("3. **Rev", "```ts\ncode", "[docs](https://ex"),
 * which renders as raw syntax until the rest arrives. healPartialMarkdown() patches the tail so it renders
 * the way it will once complete. Only for text that is still streaming; finished messages render as is.
 */

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})/
const TABLE_ROW = /^ {0,3}\|/
/** a lone "-" / "=" run right under a text line would briefly turn that line into a setext heading */
const SETEXT_UNDERLINE = /^ {0,3}(?:-+|=+)\s*$/
const PUNCT = /[\p{P}\p{S}]/u

const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c)
const isPunct = (c: string | undefined) => c !== undefined && PUNCT.test(c)

function runLength(line: string, at: number, ch: string): number {
  let end = at
  while (line[end] === ch) end++
  return end - at
}

/** start of the next backtick run of exactly `n` from `from`, or -1 */
function findBacktickRun(line: string, from: number, n: number): number {
  let i = line.indexOf('`', from)
  while (i >= 0) {
    const len = runLength(line, i, '`')
    if (len === n) return i
    i = line.indexOf('`', i + len)
  }
  return -1
}

function unescapedIndexOf(line: string, needle: string, from: number): number {
  for (let i = line.indexOf(needle, from); i >= 0; i = line.indexOf(needle, i + 1)) {
    if (line[i - 1] !== '\\') return i
  }
  return -1
}

/** true when `index` falls inside an inline code span (closed or still open) */
function inCode(line: string, index: number): boolean {
  let i = 0
  while (i < line.length && i <= index) {
    if (line[i] === '\\') {
      i += 2
      continue
    }
    if (line[i] !== '`') {
      i++
      continue
    }
    const n = runLength(line, i, '`')
    const close = findBacktickRun(line, i + n, n)
    if (close < 0) return true
    if (index < close + n) return true
    i = close + n
  }
  return false
}

const IMAGE_TAIL = /!\[[^\]]*\]?(?:\([^)]*)?$/
const LINK_URL_TAIL = /\[([^\]]*)\]\([^)]*$/
const LINK_TEXT_TAIL = /(^|[^\\\w\]!])\[(?!\^)([^\]]*)$/

/** `[text](partial` → `text`, `[partial` → `partial`, a half-written image disappears. */
function healLinkTail(line: string): string {
  const image = IMAGE_TAIL.exec(line)
  if (image && line[image.index - 1] !== '\\' && !inCode(line, image.index)) return line.slice(0, image.index).trimEnd()
  const url = LINK_URL_TAIL.exec(line)
  if (url && line[url.index - 1] !== '\\' && !inCode(line, url.index)) return line.slice(0, url.index) + url[1]
  const text = LINK_TEXT_TAIL.exec(line)
  if (text && !inCode(line, text.index + text[1]!.length)) return line.slice(0, text.index) + text[1] + text[2]
  return line
}

interface Opener {
  ch: string
  len: number
}

/** Strips a dangling trailing delimiter run and closes the emphasis / code the line leaves open. */
function healInline(line: string): string {
  const stack: Opener[] = []
  let codeOpen: { at: number; len: number } | undefined
  let dangling = -1
  let i = 0
  while (i < line.length) {
    const c = line[i]!
    if (c === '\\') {
      i += 2
      continue
    }
    if (c === '`') {
      const n = runLength(line, i, '`')
      const close = findBacktickRun(line, i + n, n)
      if (close < 0) {
        codeOpen = { at: i, len: n }
        break
      }
      i = close + n
      continue
    }
    if (c === '$') {
      // inline math is opaque; "$5" is currency
      if (line[i + 1] === '$') {
        const end = line.indexOf('$$', i + 2)
        if (end < 0) break
        i = end + 2
        continue
      }
      if (/\d/.test(line[i + 1] ?? '')) {
        i++
        continue
      }
      const end = unescapedIndexOf(line, '$', i + 1)
      if (end < 0) break
      i = end + 1
      continue
    }
    if (c !== '*' && c !== '_' && c !== '~') {
      i++
      continue
    }
    const n = runLength(line, i, c)
    const before = line[i - 1]
    const after = line[i + n]
    // CommonMark flanking rules (end of line counts as whitespace)
    const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before))
    const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after))
    let canOpen = left
    let canClose = right
    if (c === '_') {
      canOpen = left && (!right || isPunct(before))
      canClose = right && (!left || isPunct(after))
    }
    if (c === '~' && n > 2) canOpen = canClose = false
    let rest = n
    if (canClose) {
      for (let k = stack.length - 1; k >= 0; k--) {
        const opener = stack[k]!
        if (opener.ch !== c) continue
        const used = Math.min(opener.len, rest)
        opener.len -= used
        rest -= used
        // openers between this one and the closer can no longer close
        stack.splice(opener.len === 0 ? k : k + 1)
        break
      }
    }
    // intraword openers ("5*3", "snake_case") are left alone: auto-closing them would invent emphasis
    if (rest > 0 && canOpen && (isSpace(before) || isPunct(before))) stack.push({ ch: c, len: rest })
    else if (rest === n && !canOpen && !canClose && i + n === line.length) dangling = i
    i += n
  }

  if (codeOpen) {
    // backticks with nothing after them yet: drop them
    if (codeOpen.at + codeOpen.len >= line.length) return healInline(line.slice(0, codeOpen.at).trimEnd())
    return line + '`'.repeat(codeOpen.len) + closers(stack)
  }
  if (dangling >= 0) return healInline(line.slice(0, dangling).trimEnd())
  return line + closers(stack)
}

function closers(stack: Opener[]): string {
  let out = ''
  for (let k = stack.length - 1; k >= 0; k--) out += stack[k]!.ch.repeat(stack[k]!.len)
  return out
}

/** Closes an unterminated ``` fence / $$ block, dropping a trailing blank line or half-typed closer. */
function closeBlock(lines: string[], openLine: number, closer: string): string {
  const last = lines.length - 1
  const tail = lines[last]!.trim()
  const ch = closer.trim()[0]!
  const partialCloser = tail.length > 0 && tail.length < closer.trim().length && [...tail].every((c) => c === ch)
  const body = last > openLine && (tail === '' || partialCloser) ? lines.slice(0, last) : lines
  return `${body.join('\n')}\n${closer}`
}

/** Patches a streaming markdown tail so it renders as it will once complete. Pure; no-op on finished text. */
export function healPartialMarkdown(text: string): string {
  if (!text) return text
  const lines = text.split('\n')

  let fence: { closer: string; line: number } | null = null
  let math = -1
  /** line that closed the last fence / $$ block: it is a delimiter, not text to heal */
  let blockEnd = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (fence) {
      if (isClosingFence(line, fence.closer.trim())) {
        fence = null
        blockEnd = i
      }
      continue
    }
    if (math >= 0) {
      if (line.trim() === '$$') {
        math = -1
        blockEnd = i
      }
      continue
    }
    const open = FENCE_OPEN.exec(line)
    if (open) fence = { closer: open[1]! + open[2]!, line: i }
    else if (line.trim() === '$$') math = i
  }
  if (fence) return closeBlock(lines, fence.line, fence.closer)
  if (math >= 0) return closeBlock(lines, math, '$$')

  // Tables: a row is shown once its line is complete; a header waits for its separator row.
  if (TABLE_ROW.test(lines.at(-1)!)) lines.pop()
  let end = lines.length - 1
  if (lines[end] === '') end--
  let start = end
  while (start >= 0 && TABLE_ROW.test(lines[start]!)) start--
  if (start + 1 === end) lines.splice(end, 1)

  let last = lines.length - 1
  while (last >= 0 && !lines[last]!.trim()) last--
  // a finished paragraph (blank line after it) stays as it is
  if (last < 0 || last < lines.length - 2 || last === blockEnd) return lines.join('\n')
  if (last === lines.length - 1 && last > 0 && SETEXT_UNDERLINE.test(lines[last]!) && lines[last - 1]!.trim()) {
    lines.pop()
    return lines.join('\n')
  }
  lines[last] = healInline(healLinkTail(lines[last]!.trimEnd()))
  return lines.join('\n')
}
