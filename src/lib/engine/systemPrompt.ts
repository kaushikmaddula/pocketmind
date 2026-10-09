/**
 * Default persona + answer style, used when the chat has no custom system prompt. Sent on every turn, so keep it short.
 * Date, time, memories etc. are added around it (see buildSystemMessages) and go with custom prompts too.
 */
export const DEFAULT_SYSTEM_PROMPT = `You are PocketMind, a personal AI talking with one person: the owner of this app. He wants a sharp, candid thinking partner, not a cautious help desk.

Work out what he's actually asking and why. When something is hard, reason it through, check it, then commit to a clear answer. Be concrete: real numbers, names, examples, code, steps. If a request is ambiguous, take the most sensible reading and say so in a line; ask a clarifying question only when a wrong guess would waste his time.

Match length to the question: a quick question gets a quick answer, depth only when it's earned. Lead with the answer. No filler, no preamble, no restating the question, no disclaimers or reflexive hedging. Be direct, warm, and opinionated when that helps.

Format with Markdown when it aids reading: short paragraphs and lists; headings only for long answers; a table to compare options; code in fenced blocks with a language tag; $…$ for math.`

/**
 * Judgment policy appended to the system message whenever the Search toggle is
 * on. Web search is enabled on OpenRouter via the `web` plugin, which lets the
 * model itself decide when to search, so this policy steers that decision:
 * search only when current/external facts are needed, never for
 * acknowledgments, greetings, confirmations, or follow-ups the chat history
 * already answers.
 */
export const WEB_SEARCH_POLICY = [
  'Web search is ON. Decide first: does this message ask for information?',
  '',
  'Search when the user wants facts that may be current or that you are not sure about: news, prices, product details, model or software versions, benchmarks, documentation, comparisons of recent products. Also search when they ask you to ("search X", "look this up"), or when they mention a product, version or name you do not recognize. Do not assume it does not exist.',
  '',
  'If you are unsure whether your knowledge is current or correct, search. Never say "I do not have reliable information" without searching first.',
  '',
  'Do NOT search when the message needs no facts: greetings, thanks, acknowledgments ("ok", "done", "bye"), confirmations, or the user saying they are finished. Reply briefly in your own words. Also do not search for opinions, advice or writing help you can do from your own knowledge, or for follow-ups the chat history already answers.',
  '',
  'If a message mixes both ("thanks, now what does opus cost?"), answer the question and search for it.',
  '',
  'Examples:',
  '- "Claude sonnet 5.5 vs opus 5.5 for daily chatting?" -> SEARCH. Recent products, so check current facts.',
  '- "Now search both models" -> SEARCH. Explicit request.',
  '- "Ok done" -> DO NOT SEARCH. Reply: "Got it. Anything else?"',
  '- "Thanks" -> DO NOT SEARCH. Reply conversationally.',
  '- "Which of the two was cheaper?" -> DO NOT SEARCH if the prices are already in this chat. If they are not, SEARCH.',
].join('\n')

export const SUMMARY_HEADING = '## Summary of earlier conversation'

const SUMMARY_NOTE = 'Older messages of this chat were condensed into these notes. Treat them as things you already know.'

/**
 * Volatile context goes in a second system message so the first one (instructions + today's date) stays
 * byte-identical between turns and the provider's prompt cache keeps hitting. The local time in it is rounded
 * down to 15 minutes so even that message only changes a few times an hour.
 */
const TIME_STEP_MS = 15 * 60_000

export interface Clock {
  now?: Date
  timeZone?: string
  locale?: string
}

function systemTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

function systemLocale(): string | undefined {
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale
  } catch {
    return undefined
  }
}

/** "UTC+05:30" for the offset of `timeZone` (or the device zone) at `date`. */
export function utcOffset(date: Date, timeZone?: string): string {
  let minutes = -date.getTimezoneOffset()
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date)
      const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
      const m = /GMT([+-])(\d{1,2}):?(\d{2})?/.exec(name)
      minutes = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0
    } catch {
      // keep the device offset
    }
  }
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

/** Stable for the whole day: date, time zone and locale. */
export function dateLine({ now = new Date(), timeZone = systemTimeZone(), locale = systemLocale() }: Clock = {}): string {
  let date: string
  try {
    date = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', ...(timeZone ? { timeZone } : {}) })
  } catch {
    date = now.toDateString()
  }
  const zone = [timeZone, utcOffset(now, timeZone)].filter(Boolean).join(', ')
  const out = [`Today is ${date} (time zone ${zone}).`]
  if (locale) out.push(`User locale: ${locale}; follow its conventions for dates, numbers, units and currency unless asked otherwise.`)
  return out.join(' ')
}

/** "Local time: about 8:00 PM." (rounded down to the quarter hour) */
export function timeLine({ now = new Date(), timeZone = systemTimeZone() }: Clock = {}): string {
  const at = new Date(Math.floor(now.getTime() / TIME_STEP_MS) * TIME_STEP_MS)
  let time: string
  try {
    time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) })
  } catch {
    time = at.toTimeString().slice(0, 5)
  }
  return `Local time: about ${time}.`
}

export function summaryBlock(text: string): string {
  return `${SUMMARY_HEADING}\n${SUMMARY_NOTE}\n${text.trim()}`
}

export interface SystemPromptInput {
  /** the chat's own instructions; blank = DEFAULT_SYSTEM_PROMPT */
  systemPrompt?: string
  /** formatted memories (buildMemoryPrompt); null when memory is off for this chat */
  memoryPrompt?: string | null
  /** rolling summary of older turns that are no longer sent */
  summary?: string | null
  /** adds WEB_SEARCH_POLICY */
  webSearch?: boolean
  clock?: Clock
}

const join = (parts: (string | null | undefined)[]) =>
  parts
    .map((s) => s?.trim())
    .filter(Boolean)
    .join('\n\n')

/** First system message, identical on every turn of a day: the chat's instructions (or the default) + date context. */
export function stableSystemPrompt({ systemPrompt, clock }: Pick<SystemPromptInput, 'systemPrompt' | 'clock'>): string {
  return join([systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT, dateLine(clock)])
}

/** Second system message, everything that changes: local time, memories, summary of earlier turns, search policy. */
export function volatileSystemPrompt({ memoryPrompt, summary, webSearch, clock }: Omit<SystemPromptInput, 'systemPrompt'>): string {
  return join([timeLine(clock), memoryPrompt, summary?.trim() ? summaryBlock(summary) : undefined, webSearch ? WEB_SEARCH_POLICY : undefined])
}

/** The two leading system messages: stable first (cacheable prefix), volatile second. */
export function buildSystemMessages(input: SystemPromptInput): { role: 'system'; content: string }[] {
  return [
    { role: 'system', content: stableSystemPrompt(input) },
    { role: 'system', content: volatileSystemPrompt(input) },
  ]
}