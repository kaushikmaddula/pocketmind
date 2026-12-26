import { plainText } from '@/native/snapshot'

// Leave incomplete markup out of speech. In particular a code block can contain
// many periods before its closing fence arrives in a later stream event.
export function spokenSentences(markdown: string, final: boolean): string[] {
  const readable = markdown
    .replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, '\n')
    .replace(/!?\[[^\]\n]*\]\([^)]*$/g, '')
    .replace(/https?:\/\/[^\s)]+/g, '')
    .replace(/\[\d+(?:,\s*\d+)*\]/g, '')
  const text = plainText(readable, 24000)
  const sentences: string[] = []
  let start = 0
  const boundary = /[.!?。！？।]+["'”’)\]]*|\n+/g
  let match: RegExpExecArray | null
  while ((match = boundary.exec(text))) {
    const end = boundary.lastIndex
    const mark = match[0]
    const lineBreak = mark[0] === '\n'
    if (!lineBreak && !/^[。！？।]/.test(mark)) {
      // Wait for lookahead so "3." followed by "14" is never read as two sentences.
      if (end < text.length ? !/\s/.test(text[end]!) : !final && !/\s$/.test(readable)) continue
      if (mark === '.') {
        const before = text.slice(start, match.index).trim()
        if (/^\d+$/.test(before) || /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|e\.g|i\.e)$/i.test(before) || /\b[A-Z]$/.test(before)) continue
      }
    }
    const sentence = text.slice(start, end).trim()
    if (sentence) sentences.push(sentence)
    start = end
  }
  if (final && text.slice(start).trim()) sentences.push(text.slice(start).trim())
  return sentences
}
