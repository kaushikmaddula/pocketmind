import type { ReactNode } from 'react'
import type { ExtraProps } from 'react-markdown'
import { Check, Copy } from 'lucide-react'
import { useCopy } from '../hooks/useCopy'

type HastElement = NonNullable<ExtraProps['node']>
type HastChild = HastElement['children'][number]

function textOf(node: HastElement | HastChild): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

function languageOf(code: HastElement | undefined): string {
  const cls: unknown = code?.properties.className
  const list: string[] = Array.isArray(cls) ? cls.map(String) : typeof cls === 'string' ? cls.split(' ') : []
  return list.find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? ''
}

export function CodeBlock({ node, children }: { node: HastElement | undefined; children: ReactNode }) {
  const [copied, copy] = useCopy()
  const code = node?.children.find((c): c is HastElement => c.type === 'element' && c.tagName === 'code')
  const language = languageOf(code)
  const text = () => (code ? textOf(code) : '').replace(/\n$/, '')

  return (
    <div className="md-code">
      <div className="md-code-header">
        <span className="truncate">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => copy(text())}
          aria-label={copied ? 'Copied' : 'Copy code'}
          className="relative inline-flex h-8 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted normal-case transition after:absolute after:-inset-y-1 after:inset-x-0 hover:text-text active:bg-surface-2"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  )
}
