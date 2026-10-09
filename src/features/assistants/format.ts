import type { ModelInfo } from '@/lib/types'

/** First non-empty line, without leading Markdown markers or bold. */
export function firstLine(text: string): string {
  for (const line of text.split('\n')) {
    const clean = line.replace(/^[\s#>*-]+/, '').replace(/\*\*/g, '').trim()
    if (clean) return clean
  }
  return ''
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The model's display name, or its raw id when it isn't in the catalog. */
export function modelLabel(model: ModelInfo | undefined, key: string): string {
  return model?.name ?? key.slice(key.indexOf(':') + 1)
}
