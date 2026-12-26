'use dom'

/**
 * Display maths typeset with KaTeX (the same renderer as v1), as an Expo DOM component sized to its content.
 */
import katex from 'katex'
// WebKit lays out MathML itself, with system fonts available offline.

export default function MathView({ tex, color, fontSize }: { tex: string; color: string; fontSize: number; dom?: import('expo/dom').DOMProps }) {
  let html: string
  try {
    html = katex.renderToString(tex, { displayMode: true, throwOnError: false, strict: 'ignore', output: 'mathml' })
  } catch {
    return <span style={{ color, fontSize }}>{tex}</span>
  }
  return (
    <div
      style={{ color, fontSize, margin: 0, padding: '2px 0', overflowX: 'auto', overflowY: 'hidden', background: 'transparent', WebkitTextSizeAdjust: '100%' }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
