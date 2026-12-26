/** Read a public page through Exa, then select passages in the Brain. */
import type { Tool, ToolContext, ToolResult } from '../contracts'
import { readUrl, type ReadResult } from './read-url'
import { outline } from './util/html'
import { UNTRUSTED } from './util/exa'
import { hybridScores } from './util/rank'
import { chunkText, domainOf, int, oneLine, selectRelevant, str, TOOL_OUTPUT_LIMIT } from './util/text'

export const webFetch: Tool = {
  name: 'web_fetch',
  description:
    'Read a public article, documentation page or PDF with Exa. Supply a question to select relevant passages ' +
    'or part to page through long documents. Use fresh for current prices, breaking news and changing facts. ' +
    'Never submit private links. If a page cannot be retrieved, state the limitation and cite another verified source.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full http(s) URL to read.' },
      question: {
        type: 'string',
        description: 'What you need from this page (e.g. "price of the 256 GB model", "refund policy"). Long pages are cut down to the passages that answer it.',
      },
      part: { type: 'integer', minimum: 1, description: 'For long pages without a question: which part to read (1 = start). The result says how many parts exist.' },
      fresh: { type: 'boolean', description: 'Require a fresh Exa crawl for time-sensitive facts.' },
    },
    required: ['url'],
    additionalProperties: false,
  },
  risk: 'read',
  available: (ctx) => Boolean(ctx.env.EXA_API_KEY?.trim()),
  title: () => 'Reading with Exa',
  async run(args, ctx) {
    const url = str(args.url)
    if (!url) return { content: 'Error: `url` is required.', isError: true }
    const question = str(args.question)
    const read = await readUrl(ctx, url, { fresh: args.fresh === true })
    return formatRead(ctx, read, { question, part: int(args.part, 1, 1, 10_000) })
  },
}

export async function formatRead(ctx: Pick<ToolContext, 'models'>, read: ReadResult, opts: { question?: string; part?: number }): Promise<ToolResult> {
  const meta = [read.kind.toUpperCase(), read.published ? `published ${read.published.slice(0, 10)}` : '', read.byline ?? '', `${read.text.length.toLocaleString('en-IN')} chars`]
    .filter(Boolean)
    .join(' · ')
  const header = `${UNTRUSTED}\n# ${read.title}\nURL: ${read.url}\n${meta}${read.notes.length ? `\nNote: ${read.notes.join(' ')}` : ''}\n\n`

  let body = read.text
  let footer = ''
  const budget = TOOL_OUTPUT_LIMIT - header.length - 480
  if (!body.trim()) body = '(The page has no readable text.)'
  if (body.length > budget) {
    if (opts.question) {
      const chunks = chunkText(body, 900)
      const scores = await hybridScores(ctx.models, opts.question, chunks, { maxEmbed: 400 })
      body = selectRelevant(body, opts.question, budget, scores)
      footer += `\n\n[Long page: showing the passages most relevant to "${oneLine(opts.question, 80)}" (${body.length.toLocaleString('en-IN')} of ${read.text.length.toLocaleString('en-IN')} chars). Ask a different question or use part=N to read sequentially.]`
    } else {
      const parts = chunkText(body, budget - 400)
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
    citations: [{ url: read.url, title: read.title, snippet: oneLine(body, 200) }],
    display: `Read **${read.title}** (${domainOf(read.url)}, ${read.kind}, Exa${read.via === 'cache' ? ', cached' : ''})`,
  }
}
