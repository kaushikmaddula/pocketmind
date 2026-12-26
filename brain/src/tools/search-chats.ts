/**
 * search_chats: find what the owner said or decided in earlier conversations. Keyword hits come from core's FTS5
 * index (searchMessages); when the full query finds too little, each key term is searched separately, then
 * everything is re-ranked by meaning with bge-m3 so "what did I decide about the car app" finds the right chat.
 */
import type { SearchHit } from '../../../shared/protocol'
import type { Tool, ToolContext } from '../contracts'
import { searchMessages } from '../core/api'
import { hybridScores } from './util/rank'
import { int, oneLine, str, tokenize } from './util/text'

export function formatDate(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString().slice(0, 10)
  }
}

/** FTS5 treats quotes, colons, hyphens etc. as syntax; keep words only. */
export function ftsSafe(q: string): string {
  return q.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
}

export async function findChats(ctx: Pick<ToolContext, 'db' | 'models' | 'projectId'>, query: string, limit: number): Promise<SearchHit[]> {
  const pool = new Map<string, SearchHit>()
  const add = (hits: SearchHit[]) => {
    for (const h of hits) {
      const prev = pool.get(h.messageId)
      if (!prev || h.score > prev.score) pool.set(h.messageId, h)
    }
  }
  const safe = ftsSafe(query)
  if (safe) add(safeSearch(ctx, safe, limit * 3))
  if (pool.size < limit) {
    const terms = [...new Set(tokenize(query))].sort((a, b) => b.length - a.length).slice(0, 4)
    for (const t of terms) add(safeSearch(ctx, t, limit * 2))
  }
  const hits = [...pool.values()]
  if (hits.length <= 1) return hits
  const texts = hits.map((h) => `${h.title}\n${h.snippet}`)
  const scores = await hybridScores(ctx.models, query, texts, { maxEmbed: 120 })
  return hits
    .map((h, i) => ({ h, s: scores[i] ?? 0 }))
    .sort((a, b) => b.s - a.s)
    .filter(perConversation(2))
    .slice(0, limit)
    .map((x) => ({ ...x.h, score: Number(x.s.toFixed(4)) }))
}

/** At most `n` hits per conversation, so one long chat can't crowd out the others. */
function perConversation(n: number) {
  const seen = new Map<string, number>()
  return (x: { h: SearchHit }) => {
    const c = (seen.get(x.h.conversationId) ?? 0) + 1
    seen.set(x.h.conversationId, c)
    return c <= n
  }
}

function safeSearch(ctx: Pick<ToolContext, 'db' | 'projectId'>, q: string, limit: number): SearchHit[] {
  try {
    return searchMessages(ctx.db, q, limit, ctx.projectId ?? null)
  } catch {
    return []
  }
}

export const searchChats: Tool = {
  name: 'search_chats',
  description:
    "Search the owner's past conversations with you (in the current project, by keywords and meaning). Use it when the owner " +
    'refers to something discussed before ("what did we decide about…", "the recipe you gave me last week", ' +
    '"continue the plan from earlier"), or when earlier context would make the answer more specific. Returns ' +
    'matching snippets with chat titles, dates and ids.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'What to look for, e.g. "car app pricing decision" or "Goa trip budget".' },
      limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Max results (default 8).' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Searching past chats for “${oneLine(str(args.query), 60)}”`,
  // incognito chats must not draw on the owner's history
  available: (ctx) => !ctx.incognito && !ctx.memoryDisabled && ctx.settings().memoryEnabled,
  async run(args, ctx) {
    if (ctx.incognito || ctx.memoryDisabled || !ctx.settings().memoryEnabled) return { content: 'Chat recall is disabled.', isError: true }
    const query = str(args.query)
    if (!query) return { content: 'Error: `query` is required.', isError: true }
    const limit = int(args.limit, 8, 1, 20)
    const hits = await findChats(ctx, query, limit)
    if (!hits.length) return { content: `No past chats match "${query}".` }
    let tz = 'Asia/Kolkata'
    try {
      tz = ctx.settings().timezone || tz
    } catch {
      // default IST
    }
    const lines = hits.map(
      (h, i) =>
        `[${i + 1}] "${h.title || 'Untitled chat'}" — ${formatDate(h.createdAt, tz)}${h.conversationId === ctx.conversationId ? ' (this chat)' : ''}\n` +
        `${oneLine(h.snippet, 500)}\n(conversationId=${h.conversationId}, messageId=${h.messageId})`,
    )
    return {
      content: `Past chats matching "${query}" (${hits.length}, best first):\n\n${lines.join('\n\n')}`,
      display: hits.slice(0, 5).map((h) => `- ${h.title || 'Untitled'} (${formatDate(h.createdAt, tz)})`).join('\n'),
    }
  },
}
