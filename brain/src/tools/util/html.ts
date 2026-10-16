/**
 * HTML → clean Markdown, Workers-compatible (no real DOM): linkedom parses, Mozilla Readability finds the article,
 * and a small serializer below writes Markdown. Listing pages (news fronts, search results) where Readability keeps
 * too little fall back to the whole cleaned body so the links survive.
 */
import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'

export interface ReadablePage {
  title: string
  markdown: string
  byline?: string
  published?: string
  description?: string
  siteName?: string
  lang?: string
  /** visible text length of the whole page body (for "is this JS-rendered?" checks) */
  bodyTextLength: number
}

/** Readability is O(n²)-ish on huge pages; above this we use the cheaper body extractor. */
const READABILITY_MAX_HTML = 900_000

const DROP = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'svg', 'canvas', 'form', 'button', 'input', 'select',
  'textarea', 'object', 'embed', 'video', 'audio', 'picture', 'source', 'link', 'meta', 'head', 'dialog',
])
const CHROME = new Set(['nav', 'footer', 'aside', 'header'])
const JUNK_PATTERN = /(^|[\s_-])(cookie|consent|gdpr|newsletter|subscribe|advert|ad-slot|ads|promo|share|social|related|breadcrumb|sidebar|popup|modal|banner|comments?)([\s_-]|$)/i

type El = {
  nodeType: number
  nodeName: string
  tagName?: string
  textContent: string | null
  childNodes: ArrayLike<El>
  getAttribute?(n: string): string | null
  querySelector?(s: string): El | null
  querySelectorAll?(s: string): ArrayLike<El>
  remove?(): void
  parentNode?: El | null
}

export function htmlToMarkdown(html: string, baseUrl: string): ReadablePage {
  const { document } = parseHTML(html) as unknown as { document: El & { body?: El; documentElement?: El; querySelector(s: string): unknown } }
  const meta = (sel: string) => (document.querySelector(sel) as unknown as El | null)?.getAttribute?.('content')?.trim() || undefined
  const docTitle =
    meta('meta[property="og:title"]') ||
    ((document.querySelector('title') as unknown as El | null)?.textContent ?? '').trim() ||
    ''
  const published =
    meta('meta[property="article:published_time"]') ||
    meta('meta[name="date"]') ||
    meta('meta[itemprop="datePublished"]') ||
    (document.querySelector('time[datetime]') as unknown as El | null)?.getAttribute?.('datetime') ||
    undefined
  const description = meta('meta[name="description"]') || meta('meta[property="og:description"]')
  const siteName = meta('meta[property="og:site_name"]')
  const lang = (document.documentElement as unknown as El | null)?.getAttribute?.('lang') || undefined
  const body = (document.body ?? document.documentElement) as unknown as El
  const bodyTextLength = visibleTextLength(body)

  let markdown = ''
  let title = docTitle
  let byline: string | undefined
  if (html.length <= READABILITY_MAX_HTML) {
    try {
      const { document: copy } = parseHTML(html)
      const article = new Readability(copy as never, { charThreshold: 300, keepClasses: true }).parse()
      if (article?.content && (article.textContent?.length ?? 0) > Math.min(1500, bodyTextLength * 0.3)) {
        const { document: frag } = parseHTML(`<!doctype html><html><body>${article.content}</body></html>`)
        markdown = toMarkdown(frag.body as unknown as El, baseUrl)
        title = article.title?.trim() || title
        byline = article.byline?.trim() || undefined
      }
    } catch {
      // fall through to the body extractor
    }
  }
  if (!markdown) {
    stripChrome(body)
    const main =
      (document.querySelector('article') as unknown as El | null) ??
      (document.querySelector('main, [role="main"], #content, .content') as unknown as El | null)
    const root = main && visibleTextLength(main) > bodyTextLength * 0.4 ? main : body
    markdown = toMarkdown(root, baseUrl)
  }
  return { title: oneLineTitle(title), markdown: tidy(markdown), byline, published, description, siteName, lang, bodyTextLength }
}

function oneLineTitle(t: string): string {
  return t.replace(/\s+/g, ' ').trim().slice(0, 300)
}

function visibleTextLength(el: El | null | undefined): number {
  if (!el) return 0
  let n = 0
  const walk = (node: El) => {
    if (node.nodeType === 3) n += (node.textContent ?? '').replace(/\s+/g, ' ').trim().length
    else if (node.nodeType === 1 && !DROP.has(node.nodeName.toLowerCase())) for (const c of Array.from(node.childNodes)) walk(c)
  }
  walk(el)
  return n
}

/** Removes nav/footers/cookie banners etc. in place (only used by the fallback extractor). */
function stripChrome(root: El): void {
  const kill: El[] = []
  const walk = (node: El) => {
    if (node.nodeType !== 1) return
    const tag = node.nodeName.toLowerCase()
    const cls = `${node.getAttribute?.('class') ?? ''} ${node.getAttribute?.('id') ?? ''}`
    const role = node.getAttribute?.('role') ?? ''
    if (
      DROP.has(tag) ||
      CHROME.has(tag) ||
      role === 'navigation' ||
      role === 'banner' ||
      role === 'contentinfo' ||
      node.getAttribute?.('aria-hidden') === 'true' ||
      (tag !== 'body' && tag !== 'main' && tag !== 'article' && JUNK_PATTERN.test(cls))
    ) {
      kill.push(node)
      return
    }
    for (const c of Array.from(node.childNodes)) walk(c)
  }
  walk(root)
  for (const k of kill) k.remove?.()
}

function absolute(href: string, base: string): string | undefined {
  if (!href || href.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(href)) return undefined
  try {
    return new URL(href, base).toString()
  } catch {
    return undefined
  }
}

/** Serializes a DOM subtree to Markdown. Handles the elements that matter for reading; drops the rest. */
export function toMarkdown(root: El, baseUrl: string): string {
  const out: string[] = []

  const inline = (node: El): string => {
    if (node.nodeType === 3) return (node.textContent ?? '').replace(/\s+/g, ' ')
    if (node.nodeType !== 1) return ''
    const tag = node.nodeName.toLowerCase()
    if (DROP.has(tag)) return ''
    const kids = () => joinInline(Array.from(node.childNodes), inline)
    switch (tag) {
      case 'br':
        return '\n'
      case 'strong':
      case 'b': {
        const t = kids().trim()
        return t ? `**${t}**` : ''
      }
      case 'em':
      case 'i': {
        const t = kids().trim()
        return t ? `*${t}*` : ''
      }
      case 'code': {
        const t = (node.textContent ?? '').trim()
        return t ? `\`${t.replace(/`/g, '\\`')}\`` : ''
      }
      case 'a': {
        const t = kids().replace(/\s+/g, ' ').trim()
        const href = absolute(node.getAttribute?.('href') ?? '', baseUrl)
        if (!t) return ''
        return href ? `[${t.replace(/[[\]]/g, '')}](${href})` : t
      }
      case 'img': {
        const alt = (node.getAttribute?.('alt') ?? '').trim()
        return alt ? `[image: ${alt}]` : ''
      }
      case 'sup':
        return `^${kids().trim()}`
      default:
        return kids()
    }
  }

  const block = (node: El, depth = 0): void => {
    if (node.nodeType === 3) {
      const t = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (t) out.push(t)
      return
    }
    if (node.nodeType !== 1) return
    const tag = node.nodeName.toLowerCase()
    if (DROP.has(tag)) return
    switch (tag) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const t = inline(node).replace(/\s+/g, ' ').trim()
        if (t) out.push(`${'#'.repeat(Number(tag[1]))} ${t}`)
        return
      }
      case 'p':
      case 'figcaption':
      case 'summary':
      case 'dt':
      case 'dd':
      case 'caption': {
        const t = inline(node).replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
        if (t) out.push(t)
        return
      }
      case 'ul':
      case 'ol': {
        const items = Array.from(node.childNodes).filter((c) => c.nodeName.toLowerCase() === 'li')
        const lines = items
          .map((li, i) => {
            const nested = Array.from(li.childNodes).filter((c) => ['ul', 'ol'].includes(c.nodeName.toLowerCase()))
            const own = Array.from(li.childNodes)
              .filter((c) => !nested.includes(c))
              .map(inline)
              .join('')
              .replace(/\s+/g, ' ')
              .trim()
            const marker = tag === 'ol' ? `${i + 1}.` : '-'
            const pad = '  '.repeat(depth)
            let line = own ? `${pad}${marker} ${own}` : ''
            for (const n of nested) {
              const sub: string[] = []
              const save = out.length
              block(n, depth + 1)
              sub.push(...out.splice(save))
              if (sub.length) line += `${line ? '\n' : ''}${sub.join('\n')}`
            }
            return line
          })
          .filter(Boolean)
        if (lines.length) out.push(lines.join('\n'))
        return
      }
      case 'pre': {
        const code = (node.textContent ?? '').replace(/\n+$/, '')
        const lang = /language-([\w+-]+)/.exec(node.querySelector?.('code')?.getAttribute?.('class') ?? '')?.[1] ?? ''
        if (code.trim()) out.push(`\`\`\`${lang}\n${code}\n\`\`\``)
        return
      }
      case 'blockquote': {
        const save = out.length
        for (const c of Array.from(node.childNodes)) block(c, depth)
        const inner = out.splice(save).join('\n\n')
        if (inner.trim()) out.push(inner.split('\n').map((l) => `> ${l}`).join('\n'))
        return
      }
      case 'table': {
        const t = table(node)
        if (t) out.push(t)
        return
      }
      case 'hr':
        out.push('---')
        return
      case 'img':
      case 'a':
      case 'span':
      case 'strong':
      case 'b':
      case 'em':
      case 'i':
      case 'code':
      case 'time':
      case 'small':
      case 'label':
      case 'abbr':
      case 'cite':
      case 'mark':
      case 'sup':
      case 'sub':
      case 'u': {
        const t = inline(node).replace(/\s+/g, ' ').trim()
        if (t) out.push(t)
        return
      }
      default: {
        // container: if it only holds inline content, emit it as one paragraph; else recurse into blocks
        const kids = Array.from(node.childNodes)
        const hasBlock = kids.some((c) => c.nodeType === 1 && !INLINE.has(c.nodeName.toLowerCase()))
        if (!hasBlock) {
          const t = inline(node).replace(/\s+/g, ' ').trim()
          if (t) out.push(t)
          return
        }
        let run: El[] = []
        const flush = () => {
          const t = joinInline(run, inline).replace(/\s+/g, ' ').trim()
          if (t) out.push(t)
          run = []
        }
        for (const c of kids) {
          if (c.nodeType === 3 || (c.nodeType === 1 && INLINE.has(c.nodeName.toLowerCase()))) run.push(c)
          else {
            flush()
            block(c, depth)
          }
        }
        flush()
      }
    }
  }

  const table = (node: El): string => {
    const rows = Array.from(node.querySelectorAll?.('tr') ?? [])
      .map((tr) =>
        Array.from(tr.childNodes)
          .filter((c) => ['td', 'th'].includes(c.nodeName.toLowerCase()))
          .map((c) => inline(c).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()),
      )
      .filter((r) => r.some(Boolean))
    if (!rows.length) return ''
    const width = Math.min(12, Math.max(...rows.map((r) => r.length)))
    if (width === 1) return rows.map((r) => r[0]).join('\n')
    const norm = rows.slice(0, 200).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''))
    const [head, ...rest] = norm as [string[], ...string[][]]
    return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rest.map((r) => `| ${r.join(' | ')} |`)].join('\n')
  }

  block(root)
  return out.join('\n\n')
}

const INLINE = new Set([
  'a', 'span', 'strong', 'b', 'em', 'i', 'code', 'img', 'br', 'time', 'small', 'label', 'abbr', 'cite', 'mark',
  'sup', 'sub', 'u', 's', 'q', 'kbd', 'var', 'font', 'wbr',
])

/**
 * Joins inline siblings. Adjacent elements with no whitespace between them (`<time>Oct 15</time><a>Title</a>` in
 * card layouts) would run words together, so a space goes between two elements whose edges are both word-ish.
 */
function joinInline(nodes: El[], render: (n: El) => string): string {
  let out = ''
  let prevWasElement = false
  for (const n of nodes) {
    const s = render(n)
    if (!s) continue
    const isElement = n.nodeType === 1
    if (prevWasElement && isElement && /[\p{L}\p{N}.,!?:;)\]*]$/u.test(out) && /^[\p{L}\p{N}[(*`]/u.test(s)) out += ' '
    out += s
    prevWasElement = isElement
  }
  return out
}

/** collapses blank-line runs and drops boilerplate one-word lines left by menus */
function tidy(md: string): string {
  return md
    .replace(/\n{3,}/g, '\n\n')
    .split('\n\n')
    .filter((p, i, all) => p.trim() && !(p.length < 3 && all.length > 5))
    .join('\n\n')
    .trim()
}

/**
 * Signs the HTML needs a browser: almost no visible text, an empty SPA mount point, or a bot/JS wall.
 * Used to decide when to retry through Browser Rendering.
 */
export function needsBrowser(html: string, page: Pick<ReadablePage, 'bodyTextLength' | 'markdown'>): boolean {
  if (page.bodyTextLength < 250 || page.markdown.length < 200) return true
  if (/<div[^>]+id=["'](root|app|__next|__nuxt)["'][^>]*>\s*<\/div>/i.test(html) && page.bodyTextLength < 1200) return true
  if (/(enable javascript|requires javascript|turn on javascript|just a moment\.\.\.|checking your browser)/i.test(page.markdown.slice(0, 1500)))
    return true
  return false
}

/** Markdown headings as a compact outline ("## Pricing · ## FAQ"), for long-page navigation. */
export function outline(md: string, max = 40): string[] {
  return md
    .split('\n')
    .filter((l) => /^#{1,3}\s/.test(l))
    .slice(0, max)
    .map((l) => l.trim())
}
