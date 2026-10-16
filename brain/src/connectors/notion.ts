/** Notion (internal integration token): search, read a page as text, create a page with approval. */
import type { Db, Env, RunContext, Tool } from '../contracts'
import { apiJson, argNum, argStr, gate, safeTool, truncate } from './lib'
import { getSecret, isConnected } from './store'

const API = 'https://api.notion.com/v1'
const P = 'Notion'
const VERSION = '2022-06-28'

export interface NotionSecret {
  token: string
}

interface RichText {
  plain_text?: string
}
interface Block {
  id: string
  type: string
  has_children?: boolean
  [k: string]: unknown
}
interface PageObj {
  id: string
  object: 'page' | 'database'
  url?: string
  last_edited_time?: string
  properties?: Record<string, { type: string; title?: RichText[] }>
  title?: RichText[]
  parent?: { type: string }
}

export class Notion {
  constructor(
    private readonly token: string,
    private readonly signal?: AbortSignal,
  ) {}
  req<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    return apiJson<T>(P, `${API}${path}`, { method: init.method ?? 'GET', body: init.body, headers: { authorization: `Bearer ${this.token}`, 'notion-version': VERSION } }, this.signal)
  }
}

export const rt = (r: RichText[] | undefined) => (r ?? []).map((t) => t.plain_text ?? '').join('')

export function pageTitle(p: PageObj): string {
  if (p.object === 'database') return rt(p.title) || 'Untitled database'
  const prop = Object.values(p.properties ?? {}).find((v) => v.type === 'title')
  return rt(prop?.title) || 'Untitled'
}

/** Notion blocks → readable markdown-ish text. */
export function blockText(b: Block): string {
  const data = b[b.type] as { rich_text?: RichText[]; checked?: boolean; language?: string; title?: string; url?: string } | undefined
  const text = rt(data?.rich_text)
  switch (b.type) {
    case 'heading_1':
      return `# ${text}`
    case 'heading_2':
      return `## ${text}`
    case 'heading_3':
      return `### ${text}`
    case 'bulleted_list_item':
      return `- ${text}`
    case 'numbered_list_item':
      return `1. ${text}`
    case 'to_do':
      return `- [${data?.checked ? 'x' : ' '}] ${text}`
    case 'quote':
      return `> ${text}`
    case 'callout':
      return `> ${text}`
    case 'code':
      return `\`\`\`${data?.language ?? ''}\n${text}\n\`\`\``
    case 'child_page':
      return `📄 ${data?.title ?? ''} (child page ${b.id})`
    case 'child_database':
      return `🗃️ ${data?.title ?? ''} (database ${b.id})`
    case 'bookmark':
    case 'link_preview':
    case 'embed':
      return data?.url ?? ''
    case 'divider':
      return '---'
    default:
      return text
  }
}

export async function notion(ctx: { env: Env; db: Db; signal?: AbortSignal }): Promise<Notion> {
  const s = await getSecret<NotionSecret>(ctx.env, ctx.db, 'notion')
  return new Notion(s.token, ctx.signal)
}

export async function connectNotion(token: string, signal?: AbortSignal) {
  const n = new Notion(token, signal)
  const me = await n.req<{ name?: string; bot?: { workspace_name?: string } }>('/users/me')
  const ws = me.bot?.workspace_name
  return { secret: { token } satisfies NotionSecret, account: ws ? `${me.name ?? 'Integration'} · ${ws}` : (me.name ?? 'Notion integration'), meta: { workspace: ws } }
}

/** Paragraph blocks from plain text/markdown-ish input (Notion limits rich text to 2,000 chars per block). */
export function textToBlocks(text: string): unknown[] {
  const blocks: unknown[] = []
  for (const raw of text.split(/\n{2,}|\n(?=#{1,3} |- |\d+\. )/)) {
    const line = raw.trim()
    if (!line) continue
    const h = /^(#{1,3}) (.*)$/s.exec(line)
    const li = /^- (.*)$/s.exec(line)
    const type = h ? `heading_${h[1]?.length}` : li ? 'bulleted_list_item' : 'paragraph'
    const content = (h?.[2] ?? li?.[1] ?? line).slice(0, 2000)
    blocks.push({ object: 'block', type, [type]: { rich_text: [{ type: 'text', text: { content } }] } })
    if (blocks.length >= 95) break
  }
  return blocks
}

const available = (ctx: RunContext) => isConnected(ctx.db, 'notion')

export function notionTools(): Tool[] {
  const tools: Tool[] = [
    {
      name: 'notion_search',
      description: 'Search Notion pages and databases shared with the PocketMind integration.',
      parameters: { type: 'object', properties: { query: { type: 'string' }, max: { type: 'number' } } },
      risk: 'read',
      title: (a) => `Searching Notion${a.query ? `: ${a.query}` : ''}`,
      available,
      async run(args, ctx) {
        const n = await notion(ctx)
        const r = await n.req<{ results: PageObj[] }>('/search', {
          method: 'POST',
          body: { query: argStr(args, 'query', false), page_size: argNum(args, 'max', 10, 1, 50), sort: { direction: 'descending', timestamp: 'last_edited_time' } },
        })
        const content = r.results.map((p) => `- ${p.object === 'database' ? '🗃️' : '📄'} **${pageTitle(p)}** [id ${p.id}] edited ${p.last_edited_time?.slice(0, 10)} ${p.url ?? ''}`).join('\n')
        return { content: content || 'Nothing found (is the page shared with the integration?).', display: `${r.results.length} results` }
      },
    },
    {
      name: 'notion_read_page',
      description: 'Read a Notion page as text by id or URL.',
      parameters: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      risk: 'read',
      title: () => 'Reading a Notion page',
      available,
      async run(args, ctx) {
        const n = await notion(ctx)
        const id = notionId(argStr(args, 'id'))
        const page = await n.req<PageObj>(`/pages/${id}`)
        const lines: string[] = [`# ${pageTitle(page)}`]
        let cursor: string | undefined
        for (let i = 0; i < 5; i++) {
          const r = await n.req<{ results: Block[]; has_more: boolean; next_cursor: string | null }>(`/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`)
          lines.push(...r.results.map(blockText).filter(Boolean))
          if (!r.has_more || !r.next_cursor) break
          cursor = r.next_cursor
        }
        return { content: truncate(lines.join('\n'), 7500), display: pageTitle(page) }
      },
    },
    {
      name: 'notion_create_page',
      description: 'Create a Notion page under a parent page (or as a row in a database). Shows the owner first.',
      parameters: {
        type: 'object',
        required: ['parentId', 'title', 'content'],
        properties: {
          parentId: { type: 'string', description: 'parent page or database id/URL' },
          parentType: { type: 'string', enum: ['page', 'database'], description: 'default page' },
          title: { type: 'string' },
          content: { type: 'string', description: 'text; "# " headings and "- " bullets are kept' },
        },
      },
      risk: 'draft',
      title: (a) => `Creating Notion page "${a.title}"`,
      available,
      async run(args, ctx) {
        const n = await notion(ctx)
        const parentId = notionId(argStr(args, 'parentId'))
        const isDb = argStr(args, 'parentType', false) === 'database'
        const g = await gate(ctx, {
          tool: 'notion_create_page',
          risk: 'draft',
          title: `Create Notion page "${argStr(args, 'title')}"`,
          preview: `**${argStr(args, 'title')}**\n\n${argStr(args, 'content')}`,
          editable: { title: argStr(args, 'title'), content: argStr(args, 'content') },
        })
        if (!g.approved) return g.result
        let titleProp = 'title'
        if (isDb) {
          const db = await n.req<{ properties: Record<string, { type: string }> }>(`/databases/${parentId}`)
          titleProp = Object.entries(db.properties).find(([, v]) => v.type === 'title')?.[0] ?? 'Name'
        }
        const page = await n.req<{ id: string; url: string }>('/pages', {
          method: 'POST',
          body: {
            parent: isDb ? { database_id: parentId } : { page_id: parentId },
            properties: { [titleProp]: { title: [{ type: 'text', text: { content: (g.edits.title ?? '').slice(0, 2000) } }] } },
            children: textToBlocks(g.edits.content ?? ''),
          },
        })
        return { content: `Created ${page.url}`, display: 'Page created' }
      },
    },
  ]
  return tools.map(safeTool)
}

/** Accepts a raw id, a dashed UUID or a notion.so URL. */
export function notionId(input: string): string {
  const m = /([0-9a-f]{32})(?:\?|$|#)/i.exec(input.replace(/-/g, ''))
  return m?.[1] ?? input
}
