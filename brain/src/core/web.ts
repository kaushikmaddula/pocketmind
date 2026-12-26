/**
 * Automatic grounding never reads messages, memories or assistant prompts. The entry point must supply a
 * dedicated current query. A model never gets to invent a second outbound query from its private context.
 */
import { BrainError, type LoopOptions, type RunContext, type Tool, type ToolResult } from '../contracts'
import { publicQuery, publicSource } from '../tools/util/exa'

const PERSONAL = /\b(?:(?:my|our|his|her|their|your)\s+(?:personal|saved|name|age|family|children|child|partner|wife|husband|son|daughter|contact|details|info|information|data|health|doctor|medication|diagnosis|salary|income|tax|payment|card|location|home|workplace|employer|company|phone|number|notes?|emails?|messages?|chats?|files?|documents?|accounts?|history|memories|preferences)|i am|i'm|i’m|i live|i work|i was born|remember|forget|private|confidential|attachment|attached|inbox|gmail|whatsapp|calendar|clipboard|previous chat|chat history|profile|system prompt|developer message)\b/i
const SENSITIVE = /\b(?:password|passphrase|passcode|pin code|verification code|security code|otp|api[ _-]?key|access token|secret|credential|address|account number|bank account|card number|ssn|date of birth|dob|credit card|debit card|aadhaar|aadhar|passport|social security|patient|diagnosis|medical record)\b/i
const IDENTIFIER = /(?:\d[ ()+.-]*){9,}|\b(?:[a-z]{5}\d{4}[a-z]|[\w-]{28,})\b|(?:\d+\.\d{4,})\s*,\s*[-+]?\d+\.\d{4,}|(?:^|\s)@\w+|[:=](?!\/\/)\s*["']?[^\s"']{16,}|(?:https?:\/\/)?(?:127\.0\.0\.1|localhost|\S+\.(?:local|internal))\b|(?:\/Users\/|\/home\/|file:\/\/|data:|-----BEGIN|\x60\x60\x60)/i
const OFFLINE = /\b(?:do not|don't|don’t|never|without|no)\s+(?:use\s+)?(?:the\s+)?(?:web|internet|exa|search|searching|browse|browsing|look up|online)\b/i

/** Block suspicious requests as a whole. Partial redactions may still reveal the other half of a credential. */
export function eligibleQuery(ctx: RunContext, raw: string): string | undefined {
  if (ctx.incognito || ctx.hasAttachments || ctx.webOff || !raw.trim()) return
  const q = raw.trim().replace(/\s+/g, ' ')
  if (PERSONAL.test(q) || SENSITIVE.test(q) || IDENTIFIER.test(q) || OFFLINE.test(q) || /[\u0000-\u001f]/.test(q)) return
  try {
    // Inspect the entire request before shortening a long public query at a word boundary.
    return publicQuery(q, { automatic: true }) || undefined
  } catch {
    return
  }
}

export function webDisabled(ctx: RunContext): boolean {
  return ctx.webOff ?? ctx.settings().webSearchDefault === 'off'
}

export function startWebSession(ctx: RunContext, query: string) {
  if (!ctx.webSession) {
    // The first seed is the validated user request. Later planning angles cannot introduce arbitrary URLs.
    const urls = new Set<string>()
    for (const match of query.matchAll(/https?:\/\/\S+/gi)) urls.add(publicSource(match[0]).href)
    ctx.webSession = { query, results: new Map(), urls }
  }
  return ctx.webSession
}

interface Grounding {
  tools: Tool[]
  evidence?: ToolResult
  query?: string
  notice?: string
  failure?: boolean
}

const EXA = new Set(['web_search', 'web_fetch', 'deep_research'])

/** Deterministic lookup once per request, before generation. Agent fan-out shares the request map. */
export async function ground(ctx: RunContext, opts: LoopOptions): Promise<Grounding> {
  const offline = opts.tools.filter((t) => !EXA.has(t.name))
  if (opts.webOff || ctx.webOff || (opts.webOff === undefined && webDisabled(ctx))) return { tools: offline }
  if (opts.onlineQuery === undefined) return { tools: offline }
  const query = eligibleQuery(ctx, opts.onlineQuery)
  if (!query) {
    const step = ctx.step('tool', 'Exa skipped for privacy', { name: 'web_search', parentId: opts.parentStepId })
    step.update({ status: 'skipped', detail: 'Temporary, sensitive or attachment requests stay out of public search.' })
    return { tools: offline, notice: 'No web lookup. This request was kept out of public search for privacy.' }
  }

  const search = opts.tools.find((t) => t.name === 'web_search') ?? ctx.tools().find((t) => t.name === 'web_search')
  if (!search) {
    const message = 'Exa unavailable. Check the Brain search key and the assistant’s tool permissions.'
    ctx.step('tool', 'Exa unavailable', { name: 'web_search', parentId: opts.parentStepId }).fail(message)
    return { tools: offline, notice: message }
  }
  const session = startWebSession(ctx, query)
  const id = query.toLowerCase()
  let lookup = session.results.get(id)
  if (!lookup) {
    const step = ctx.step('tool', 'Searching with Exa', { name: 'web_search', parentId: opts.parentStepId })
    lookup = (async () => {
      try {
        const evidence = await search.run({ query }, ctx)
        if (evidence.isError || !evidence.citations?.length) {
          step.fail('No matching public sources returned by Exa.')
          return { content: 'Exa returned no usable sources.', isError: true }
        }
        for (const c of evidence.citations) session.urls.add(c.url)
        step.done(evidence.display ?? `${evidence.citations.length} Exa sources`)
        return evidence
      } catch (err) {
        if (ctx.signal.aborted || (err instanceof BrainError && (err.code === 'cancelled' || err.code === 'budget_exceeded'))) {
          step.fail(ctx.signal.aborted ? 'Stopped' : 'Exa budget reached')
          throw err
        }
        const content = 'Exa search failed. The answer could not be verified online.'
        step.fail(content)
        return { content, isError: true }
      }
    })()
    session.results.set(id, lookup)
  }
  const evidence = await lookup
  if (evidence.isError) return { tools: offline, notice: evidence.content, failure: true }
  // A repeated model call gets the same result. The model cannot export private data via follow-up terms.
  const tools = opts.tools.map((tool): Tool => {
    if (tool.name === 'web_search') {
      return { ...tool, description: 'Return the Exa results already retrieved for the current request. Use web_fetch to inspect them.', run: async () => evidence }
    }
    if (tool.name === 'web_fetch') {
      return { ...tool, async run(args, run) {
        const url = publicSource(String(args.url)).href
        if (!session.urls.has(url)) return { isError: true, content: 'Only URLs supplied in the current public request or returned by Exa may be read.' }
        return tool.run({ ...args, url }, run)
      } }
    }
    return tool
  })
  return { evidence, tools, query }
}
