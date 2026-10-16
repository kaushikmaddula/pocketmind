import rehypeKatex, { type Options } from 'rehype-katex'
import 'katex/dist/katex.min.css'

/** Loaded on demand by `math.ts`: KaTeX and its stylesheet are the biggest part of the markdown stack. */
export const katexTransformer = rehypeKatex({ throwOnError: false, strict: 'ignore' } as Options)
