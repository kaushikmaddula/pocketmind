/**
 * Math rendering for model output. KaTeX (~235 KB plus fonts) only loads once a reply actually contains math;
 * until then math shows as its plain TeX source, and the block re-renders when KaTeX arrives.
 */

interface HastNode {
  type: string
  tagName?: string
  properties?: { className?: unknown }
  children?: HastNode[]
}

type Transformer = (tree: never, file: never) => void

let katex: Transformer | null = null
let requested = false
let failed = false
const listeners = new Set<() => void>()

/** True once KaTeX is loaded, or failed to load (then math stays as plain source). */
export function isMathSettled(): boolean {
  return katex !== null || failed
}

export function subscribeMath(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Starts loading KaTeX, once. */
export function requestMath(): void {
  if (requested) return
  requested = true
  void import('./katex')
    .then((m) => void (katex = m.katexTransformer as Transformer))
    .catch(() => void (failed = true))
    .finally(() => listeners.forEach((l) => l()))
}

const MATH_CLASSES = ['language-math', 'math-display', 'math-inline']

function isMath(node: HastNode | undefined): boolean {
  const list = node?.type === 'element' ? node.properties?.className : undefined
  return Array.isArray(list) && list.some((c) => MATH_CLASSES.includes(String(c)))
}

function pending(tagName: string, source: HastNode): HastNode {
  return { type: 'element', tagName, properties: { className: ['math-pending'] }, children: source.children ?? [] }
}

/** Swaps math elements (which would otherwise look like code) for their plain source. Returns whether any were found. */
function showSource(node: HastNode): boolean {
  let found = false
  node.children = node.children?.map((child) => {
    if (child.type !== 'element') return child
    if (child.tagName === 'pre' && child.children?.length === 1 && isMath(child.children[0])) {
      found = true
      return pending('div', child.children[0]!)
    }
    if (isMath(child)) {
      found = true
      return pending('span', child)
    }
    if (showSource(child)) found = true
    return child
  })
  return found
}

/** rehype plugin: KaTeX when it's loaded; otherwise plain source, and a request to load it if there's any math. */
export function rehypeLazyMath() {
  return (tree: HastNode, file: unknown) => {
    if (katex) return katex(tree as never, file as never)
    if (showSource(tree)) requestMath()
  }
}
