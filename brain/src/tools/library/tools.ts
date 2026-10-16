/** search_library + read_library_item: the model's way into the owner's saved PDFs, links, videos and notes. */
import type { Citation } from '../../../../shared/protocol'
import type { Tool } from '../../contracts'
import { clip, chunkText, int, oneLine, str, timestamp, TOOL_OUTPUT_LIMIT } from '../util/text'
import { parsePageRange } from '../util/pdf'
import { hybridScores } from '../util/rank'
import { getItemRow, hasReadyItems, itemChunks, listItems, searchChunks, type ChunkRow, type ItemRow } from './store'

function where(item: ItemRow, chunk: Pick<ChunkRow, 'page' | 'start_sec' | 'idx'>): string {
  if (chunk.page) return `p. ${chunk.page}`
  if (chunk.start_sec !== null && chunk.start_sec !== undefined) return `at ${timestamp(chunk.start_sec)}`
  return `part ${chunk.idx + 1}/${item.chunk_count}`
}

function sourceUrl(item: ItemRow, chunk?: Pick<ChunkRow, 'start_sec'>): string | undefined {
  if (!item.source || !/^https?:\/\//.test(item.source)) return undefined
  if (item.kind === 'youtube' && chunk?.start_sec) {
    const u = new URL(item.source)
    u.searchParams.set('t', `${Math.floor(chunk.start_sec)}s`)
    return u.toString()
  }
  return item.source
}

export const searchLibrary: Tool = {
  name: 'search_library',
  description:
    "Search the owner's Library — PDFs, documents, saved web pages, YouTube videos, screenshots and notes they " +
    'saved — by meaning and keywords. Use it whenever a question might be answered by something the owner saved ' +
    '("according to my insurance policy…", "in the lecture I saved…", "my notes on…"). Returns the best passages ' +
    'with item title and page/timestamp; cite them. Call with an empty query to list what is in the library.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'What to find, phrased as a question or keywords. Empty = list items.' },
      limit: { type: 'integer', minimum: 1, maximum: 12, description: 'Passages to return (default 6).' },
      projectId: { type: 'string', description: 'Only search items in this project.' },
      itemId: { type: 'string', description: 'Only search inside this one item.' },
    },
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => (str(args.query) ? `Searching your library for “${oneLine(str(args.query), 60)}”` : 'Listing your library'),
  available: (ctx) => hasReadyItems(ctx.db),
  async run(args, ctx) {
    const query = str(args.query)
    const projectId = str(args.projectId) || undefined
    if (!query) {
      const items = listItems(ctx.db, projectId).slice(0, 60)
      if (!items.length) return { content: 'The library is empty.' }
      const lines = items.map((i) => `- ${i.title} [${i.kind}, ${i.status}] id=${i.id}${i.summary ? `\n  ${oneLine(i.summary, 220)}` : ''}`)
      return { content: clip(`Library (${items.length} items):\n${lines.join('\n')}`) }
    }
    const limit = int(args.limit, 6, 1, 12)
    let qvec: Float32Array | undefined
    try {
      qvec = (await ctx.models.embed([query]))[0]
    } catch {
      // keyword-only search still works
    }
    const passages = searchChunks(ctx.db, qvec, query, { limit, projectId, itemId: str(args.itemId) || undefined })
    if (!passages.length) return { content: `Nothing in the library matches "${query}".` }
    const per = Math.floor((TOOL_OUTPUT_LIMIT - 400) / passages.length)
    const citations: Citation[] = []
    const lines = passages.map((p, i) => {
      const url = sourceUrl(p.item, p.chunk)
      if (url) citations.push({ url, title: p.item.title, snippet: oneLine(p.chunk.text, 200) })
      return `[${i + 1}] ${p.item.title} — ${where(p.item, p.chunk)} (itemId=${p.item.id}${url ? `, ${url}` : ''})\n${clip(p.chunk.text, per)}`
    })
    return {
      content: `Library passages for "${query}" (best first):\n\n${lines.join('\n\n')}\n\nUse read_library_item for more context around a passage.`,
      citations: citations.length ? citations : undefined,
      display: [...new Set(passages.map((p) => p.item.title))].slice(0, 4).map((t) => `- ${t}`).join('\n'),
    }
  },
}

export const readLibraryItem: Tool = {
  name: 'read_library_item',
  description:
    'Read one item from the owner\'s Library in full (or the part you need): its summary and text, page by page for ' +
    'PDFs and with timestamps for videos. Get the id from search_library. Long items: pass `question` to get the ' +
    'relevant sections, `pages` for a PDF page range, or `part` to read sequentially.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Library item id (from search_library).' },
      question: { type: 'string', description: 'What you need from it; long items are cut to the relevant parts.' },
      pages: { type: 'string', description: 'PDFs: page or range, e.g. "12" or "3-5".' },
      part: { type: 'integer', minimum: 1, description: 'Sequential part to read (1 = start).' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Reading library item ${str(args.id)}`,
  available: (ctx) => hasReadyItems(ctx.db),
  async run(args, ctx) {
    const item = getItemRow(ctx.db, str(args.id))
    if (!item) return { content: `Error: no library item with id "${str(args.id)}". Use search_library to find ids.`, isError: true }
    if (item.status !== 'ready') return { content: `"${item.title}" is ${item.status}${item.error ? `: ${item.error}` : ''}.`, isError: item.status === 'error' }
    let chunks = itemChunks(ctx.db, item.id)
    const header = `# ${item.title}\n${item.kind}${item.source ? ` · ${item.source}` : ''} · ${item.chunk_count} sections\n${item.summary ? `Summary: ${item.summary}\n` : ''}\n`
    let footer = ''
    const pages = str(args.pages)
    if (pages) {
      const maxPage = Math.max(0, ...chunks.map((c) => c.page ?? 0))
      const range = maxPage ? parsePageRange(pages, maxPage) : undefined
      if (!range) return { content: `${header}This item has no page ${pages} (pages 1–${maxPage || 1}).`, isError: true }
      chunks = chunks.filter((c) => (c.page ?? 0) >= range.from && (c.page ?? 0) <= range.to)
      footer = `\n\n[Pages ${range.from}–${range.to} of ${maxPage}]`
    }
    const label = (c: ChunkRow) => (c.page ? `--- Page ${c.page} ---\n` : '')
    let lastPage: number | null = null
    const full = chunks
      .map((c) => {
        const l = c.page && c.page !== lastPage ? label(c) : ''
        lastPage = c.page
        return `${l}${c.text}`
      })
      .join('\n\n')
    const budget = TOOL_OUTPUT_LIMIT - header.length - 300
    let body = full
    const question = str(args.question)
    if (full.length > budget) {
      if (question) {
        const scores = await hybridScores(ctx.models, question, chunks.map((c) => c.text), { maxEmbed: 400 })
        const ranked = chunks.map((c, i) => ({ c, s: scores[i] ?? 0 })).sort((a, b) => b.s - a.s)
        const keep: ChunkRow[] = []
        let used = 0
        for (const r of ranked) {
          if (used + r.c.text.length + 40 > budget) continue
          keep.push(r.c)
          used += r.c.text.length + 40
        }
        keep.sort((a, b) => a.idx - b.idx)
        body = keep.map((c) => `[${where(item, c)}]\n${c.text}`).join('\n\n…\n\n')
        footer += `\n\n[Showing the sections most relevant to "${oneLine(question, 80)}".]`
      } else {
        const parts = chunkText(full, budget)
        const n = Math.min(int(args.part, 1, 1, 100_000), parts.length)
        body = parts[n - 1] ?? ''
        footer += `\n\n[Part ${n} of ${parts.length}.${n < parts.length ? ` Call again with part=${n + 1} for more.` : ''}]`
      }
    }
    const url = sourceUrl(item)
    return {
      content: clip(`${header}${body}${footer}`),
      citations: url ? [{ url, title: item.title }] : undefined,
      display: `Read **${item.title}** from the library`,
    }
  },
}
