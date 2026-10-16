/**
 * Inline TeX → readable Unicode ("x^2 + \\alpha" → "x² + α") so `$…$` inside a sentence stays inline.
 * Display math (`$$…$$`) is typeset with KaTeX instead (math-view.tsx).
 */
const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝',
  infty: '∞', sum: '∑', prod: '∏', int: '∫', partial: '∂', nabla: '∇', sqrt: '√', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', implies: '⇒', iff: '⇔', mapsto: '↦',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', emptyset: '∅', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨', circ: '∘', degree: '°', ldots: '…', cdots: '⋯', dots: '…', quad: ' ', qquad: '  ', ',': ' ', ';': ' ', '!': '', '%': '%', '$': '$', '{': '{', '}': '}', '_': '_', '#': '#', '&': '&',
}

const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', x: 'ˣ', T: 'ᵀ' }
const SUB: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', i: 'ᵢ', j: 'ⱼ', n: 'ₙ', o: 'ₒ', x: 'ₓ', k: 'ₖ', m: 'ₘ', t: 'ₜ' }

function script(body: string, map: Record<string, string>, mark: string): string {
  const chars = [...body]
  return chars.every((ch) => map[ch]) ? chars.map((ch) => map[ch]).join('') : `${mark}(${body})`
}

/** Reads one argument: `{…}` group or a single character. Returns [content, nextIndex]. */
function arg(src: string, i: number): [string, number] {
  while (src[i] === ' ') i++
  if (src[i] === '{') {
    let depth = 1
    let j = i + 1
    for (; j < src.length && depth > 0; j++) {
      if (src[j] === '{') depth++
      else if (src[j] === '}') depth--
    }
    return [src.slice(i + 1, j - 1), j]
  }
  if (src[i] === '\\') {
    const m = /^\\([a-zA-Z]+|.)/.exec(src.slice(i))
    if (m) return [m[0], i + m[0].length]
  }
  return [src[i] ?? '', i + 1]
}

export function texToUnicode(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const ch = src[i]!
    if (ch === '\\') {
      const m = /^\\([a-zA-Z]+|.)/.exec(src.slice(i))
      const name = m?.[1] ?? ''
      i += (m?.[0].length ?? 1)
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        const [a, n1] = arg(src, i)
        const [b, n2] = arg(src, n1)
        i = n2
        const ta = texToUnicode(a)
        const tb = texToUnicode(b)
        out += `${ta.length > 1 ? `(${ta})` : ta}⁄${tb.length > 1 ? `(${tb})` : tb}`
      } else if (name === 'sqrt') {
        const [a, n] = arg(src, i)
        i = n
        const t = texToUnicode(a)
        out += `√${t.length > 1 ? `(${t})` : t}`
      } else if (name === 'text' || name === 'mathrm' || name === 'mathbf' || name === 'mathit' || name === 'operatorname' || name === 'textbf') {
        const [a, n] = arg(src, i)
        i = n
        out += texToUnicode(a)
      } else if (name === 'left' || name === 'right' || name === 'big' || name === 'Big' || name === 'displaystyle') {
        // sizing commands: drop
      } else if (SYMBOLS[name] !== undefined) {
        out += SYMBOLS[name]
      } else {
        out += name
      }
      continue
    }
    if (ch === '^' || ch === '_') {
      const [a, n] = arg(src, i + 1)
      i = n
      const body = texToUnicode(a)
      out += script(body, ch === '^' ? SUP : SUB, ch)
      continue
    }
    if (ch === '{' || ch === '}') {
      i++
      continue
    }
    out += ch
    i++
  }
  return out.replace(/\s+/g, ' ').trim()
}
