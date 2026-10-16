/** web_fetch: read one URL in full (article, PDF, YouTube transcript, JSON, JS-heavy page) as clean Markdown. */
import type { Tool, ToolContext, ToolResult } from '../contracts'
import { readUrl, type ReadResult } from './read-url'
import { outline } from './util/html'
import { pagesToText, parsePageRange } from './util/pdf'
import { hybridScores } from './util/rank'
import { chunkText, domainOf, int, oneLine, selectRelevant, str, TOOL_OUTPUT_LIMIT } from './util/text'

export const webFetch: Tool = {
  name: 'web_fetch',
  description:
    'Read a web page or online file in full and get its text as Markdown. Use it after web_search to read the most ' +
    'promising results, or whenever the owner gives a link. Works for articles, docs, product pages, PDFs (with page ' +
    'numbers), YouTube videos (returns the transcript with timestamps), JSON APIs, plain text, images (described) and ' +
    'pages that need JavaScript (falls back to a headless browser automatically). Long pages: pass `question` to get ' +
    'the parts most relevant to it, or page through with `part`. Private/local addresses are blocked.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full http(s) URL to read.' },
      question: {
        type: 'string',
        description: 'What you need from this page (e.g. "price of the 256 GB model", "refund policy"). Long pages are cut down to the passages that answer it.',
      },
      part: { type: 'integer', minimum: 1, description: 'For long pages without a question: which part to read (1 = start). The result says how many parts exist.' },
      pages: { type: 'string', description: 'PDFs only: page or range to read, e.g. "4" or "10-14".' },
      render: { type: 'boolean', description: 'Force a headless browser (only if a previous fetch came back empty or broken).' },
    },
    required: ['url'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Reading ${domainOf(str(args.url)) || 'a page'}`,
  async run(args, ctx) {
    const url = str(args.url)
    if (!url) return { content: 'Error: `url` is required.', isError: true }
    const question = str(args.question)
    const read = await readUrl(ctx, url, { render: args.render === true ? true : undefined, question })
    return formatRead(ctx, read, { question, part: int(args.part, 1, 1, 10_000), pages: str(args.pages) })
  },
}

const BUDGET = TOOL_OUTPUT_LIMIT - 700

export async function formatRead(ctx: Pick<ToolContext, 'models'>, read: ReadResult, opts: { question?: string; part?: number; pages?: string }): Promise<ToolResult> {
  const meta = [read.kind.toUpperCase(), read.published ? `published ${read.published.slice(0, 10)}` : '', read.byline ?? '', `${read.text.length.toLocaleString('en-IN')} chars`]
    .filter(Boolean)
    .join(' · ')
  const header = `# ${read.title}\nURL: ${read.url}\n${meta}${read.notes.length ? `\nNote: ${read.notes.join(' ')}` : ''}\n\n`

  let body = read.text
  let footer = ''
  if (read.kind === 'pdf' && read.pages && opts.pages) {
    const range = parsePageRange(opts.pages, read.pages.length)
    if (!range) return { content: `${header}Page range "${opts.pages}" is outside 1–${read.pages.length}.`, isError: true }
    body = pagesToText(read.pages, range.from, range.to)
    footer = `\n\n[Pages ${range.from}–${range.to} of ${read.pages.length}]`
  } else if (read.kind === 'pdf' && read.pages && read.pages.length > 1) {
    body = pagesToText(read.pages)
  }

  if (!body.trim()) body = '(The page has no readable text.)'
  if (body.length > BUDGET) {
    if (opts.question) {
      const chunks = chunkText(body, 900)
      const scores = await hybridScores(ctx.models, opts.question, chunks, { maxEmbed: 400 })
      body = selectRelevant(body, opts.question, BUDGET, scores)
      footer += `\n\n[Long page: showing the passages most relevant to "${oneLine(opts.question, 80)}" (${body.length.toLocaleString('en-IN')} of ${read.text.length.toLocaleString('en-IN')} chars). Ask a different question or use part=N to read sequentially.]`
    } else {
      const parts = chunkText(body, BUDGET - 400)
      const n = Math.min(Math.max(1, opts.part ?? 1), parts.length)
      const heads = n === 1 ? outline(read.text, 25) : []
      body = parts[n - 1] ?? ''
      footer +=
        `\n\n[Part ${n} of ${parts.length}.${n < parts.length ? ` Call web_fetch with part=${n + 1} for more, or pass a question to jump to the relevant parts.` : ''}]` +
        (heads.length > 3 ? `\nSections: ${heads.join(' · ').slice(0, 600)}` : '')
    }
  }
  const content = `${header}${body}${footer}`
  return {
    content: content.length > TOOL_OUTPUT_LIMIT ? content.slice(0, TOOL_OUTPUT_LIMIT) : content,
    citations: [{ url: read.url, title: read.title, snippet: oneLine(read.text, 200) }],
    display: `Read **${read.title}** (${domainOf(read.url)}, ${read.kind}${read.via === 'browser' ? ', headless browser' : ''}${read.via === 'cache' ? ', cached' : ''})`,
  }
}
