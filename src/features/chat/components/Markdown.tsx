import { memo, useDeferredValue, useMemo } from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import { ImageIcon } from 'lucide-react'
import 'katex/dist/katex.min.css'
import '../markdown.css'
import { cn } from '@/lib/cn'
import { escapeCurrency, normalizeMath, splitMarkdownBlocks } from '../markdownBlocks'
import { CodeBlock } from './CodeBlock'

interface LooseNode {
  type: string
  value?: string
  children?: LooseNode[]
}

/** Raw HTML is never rendered (react-markdown prints it as text), but `<br>` in table cells is too common to show literally. */
function rehypeLineBreaks() {
  const walk = (node: LooseNode) => {
    if (!node.children) return
    node.children = node.children.map((child) => {
      if (child.type === 'raw' && /^<br\s*\/?>$/i.test(child.value ?? '')) {
        return { type: 'element', tagName: 'br', properties: {}, children: [] } as LooseNode
      }
      walk(child)
      return child
    })
  }
  return (tree: LooseNode) => walk(tree)
}

type PluginList = NonNullable<Options['rehypePlugins']>

const remarkPlugins: PluginList = [remarkGfm, remarkMath]
const rehypePlugins: PluginList = [
  rehypeLineBreaks,
  [rehypeKatex, { throwOnError: false, strict: 'ignore' }],
  [rehypeHighlight, { detect: false }],
]

function isExternal(href: string | undefined): boolean {
  return !!href && !href.startsWith('#')
}

const components: Components = {
  a: ({ node: _node, href, children, ...rest }) =>
    isExternal(href) ? (
      <a {...rest} href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <a {...rest} href={href}>
        {children}
      </a>
    ),
  // Remote images are never loaded (CSP + privacy): show a link chip instead.
  img: ({ src, alt }) => {
    const href = typeof src === 'string' && /^https?:\/\//i.test(src) ? src : undefined
    const label = alt?.trim() || 'Image'
    const body = (
      <>
        <ImageIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </>
    )
    return href ? (
      <a className="md-img-chip" href={href} target="_blank" rel="noopener noreferrer" title={href}>
        {body}
      </a>
    ) : (
      <span className="md-img-chip">{body}</span>
    )
  },
  pre: ({ node, children }) => <CodeBlock node={node}>{children}</CodeBlock>,
  table: ({ node: _node, ...rest }) => (
    <div className="md-table">
      <table {...rest} />
    </div>
  ),
}

const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
      {text}
    </ReactMarkdown>
  )
})

export interface MarkdownProps {
  text: string
  streaming?: boolean
  className?: string
}

/** Model output renderer. Split into blocks so streaming only re-parses the tail. */
export function Markdown({ text, streaming, className }: MarkdownProps) {
  const deferred = useDeferredValue(text)
  const blocks = useMemo(() => splitMarkdownBlocks(normalizeMath(escapeCurrency(deferred))), [deferred])
  return (
    <div className={cn('markdown', streaming && 'is-streaming', className)}>
      {blocks.map((block, i) => (
        <MarkdownBlock key={i} text={block} />
      ))}
    </div>
  )
}
