'use dom'

/**
 * Display maths typeset with KaTeX (the same renderer as v1), as an Expo DOM component sized to its content.
 */
import katex from 'katex'
import 'katex/dist/katex.min.css'

export default function MathView({ tex, color, fontSize }: { tex: string; color: string; fontSize: number; dom?: import('expo/dom').DOMProps }) {
  let html: string
  try {
    html = katex.renderToString(tex, { displayMode: true, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' })
  } catch {
    html = tex
  }
  return (
    <div
      style={{ color, fontSize, margin: 0, padding: '2px 0', overflowX: 'auto', overflowY: 'hidden', background: 'transparent', WebkitTextSizeAdjust: '100%' }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
