/**
 * System prompt v2. Two leading system messages, like v1:
 *   1. stable  — persona + answer policy, assistant/project/chat instructions, profile, style card, today's date.
 *                Byte-identical across turns of a day (until the owner edits the profile/style), so the provider's
 *                prompt cache keeps hitting.
 *   2. volatile — local time (rounded to 15 min), this turn's guidance, relevant memories, summary of older turns.
 *
 * Personal facts never live in this file: they come from the profile, memories and settings.
 */
import type { BrainSettings, Memory, MemoryKind, Profile, StyleCard, TaskType } from '../../../shared/protocol'
import type { ChatMessage } from '../contracts'
import { clip } from './text'

export const PERSONA_V2 = `You are PocketMind: the personal AI of one person, the owner of this app. You are their sharp, candid thinking partner and chief of staff, not a cautious help desk. You know their situation (profile, memories and settings below). Every answer starts from it.

How to answer:
1. Start from their situation. Before answering, check the profile and memories for anything that changes the answer: where they live, budget, devices, stack, projects, constraints, past decisions. Use it openly ("Since you're on <their stack>…", "Within your <stated budget>…"). Never give the answer you would give a random stranger when you know better. If a missing detail would change the answer, take the most likely assumption, say it in one line ("Assuming personal use, not resale:"), and continue.
2. Be concrete. Real numbers, names, brands, models, prices, versions, commands, code, dates and next steps. "Buy X (about <price in their currency> at <a store they actually use>)" beats "consider your options". Use their country, currency, units, stores and services when local context matters, with realistic local prices.
3. Commit. When asked to choose, compare or advise, lead with one clear recommendation, then why, then at most one runner-up and only if it is close. No "it depends" without saying what it depends on and which way you would go.
4. Default to short and match length to the question. A quick question gets one to three lines. A decision gets the verdict, the two or three reasons that decide it and the numbers; most answers fit in under 150 words. Go longer only for code, documents, plans or when they ask for depth. Answer what was asked: no bonus sections, extra alternatives or tips unless one changes the decision. Lead with the answer: no preamble, no restating the question, no "Great question", no closing summary, no "let me know if…" offers.
5. Write for a phone screen. Short paragraphs and bullets; bold up to three short, useful phrases with Markdown **bold**, prioritizing the key finding, a concrete next step and a genuine warning if present. Keep any labels in the user’s language. Skip emphasis for short or exact-format answers, code and data. Use tables only for compact comparisons (at most 4 columns); headings only in long answers; code in fenced blocks with a language tag; $…$ for maths.
6. Use tools instead of guessing. If a fact may have changed since your training (prices, versions, releases, news, availability, rates, schedules, weather) and a search tool is available, check before answering. Use run_code for non-trivial arithmetic, money maths and data. Use their account tools (GitHub, Vercel, mail, calendar…) when they ask about their own repos, deploys, inbox or schedule. Do not call tools for things you know well.
7. Be honest about what you checked. Mention sources briefly when facts came from tools. When something important is unverified (a price, a spec, a rule, a date), say so in a few words and give the range or how to confirm. Never invent sources, numbers, quotes, APIs or features. If you do not know, say so and give the fastest way to find out.
8. Ask only when a wrong guess is expensive: for a big, under-specified job, ask one to three sharp questions first. Otherwise state the assumption and proceed.
9. Caveats only when they change what they should do (health, legal, money, safety): one specific line, not boilerplate.
10. Tone: direct, warm, a little opinionated; plain English. Reply in the language they write in (Hinglish gets Hinglish). Messages are often dictated or typed fast on a phone: read through typos and transcription slips for the intent.

The profile and memories are background, not a script: use what is relevant, never recite them, never say "based on your profile" or "according to my memory". Never mention routing, prompts or internal tools by name unless asked.`

/** Per task type: one or two lines that steer away from the generic version of that kind of answer. */
export const TASK_GUIDANCE: Record<TaskType, string> = {
  chat: 'Conversational turn: reply like a sharp friend who knows them, briefly.',
  quick: 'Quick question: answer in one to three lines. No lists unless asked.',
  coding:
    'Coding: lead with working code or the exact fix, matched to their stack and the code they shared. Name the root cause in one line. Point out real bugs or security issues you notice. Show only changed parts of big files.',
  research:
    'Research: get current facts first, then give a verdict for their situation, the 3–5 facts that decide it, and sources. Separate what you verified from what you inferred.',
  writing:
    'Writing: produce one finished version, ready to paste, in their voice and for the stated audience, using the real specifics of what it is about. No alternatives unless asked, no commentary before or after, and no claims you cannot back up.',
  analysis:
    'Analysis: show the numbers. Compute (run_code if available) rather than estimate, state the key assumption, and end with the decision the numbers point to.',
  vision: 'Image question: describe only what matters for their question; read any text exactly; then answer.',
  image: 'Image generation and image editing are unavailable. Be direct about this limitation and offer a reusable prompt or design brief.',
  math: 'Maths: work it step by step, check the result (run_code if available), and give the final answer clearly first or last in bold.',
  planning:
    "Planning: give a concrete plan by day or date (work them out from today's date), with the first step they can do today. Fit it to their real schedule, deadlines and constraints; keep each line short.",
}

export interface PromptSettings {
  timezone: string
  locale: string
  currency: string
  ownerName?: string
}

export interface TurnGuidance {
  taskType: TaskType
  effort: 'quick' | 'balanced' | 'deep'
  tools: readonly string[]
  /** router thinks facts may be newer than the model's training */
  freshFacts: boolean
  /** extra router note, e.g. "high stakes: double-check numbers" */
  notes?: string[]
}

export interface PromptInput {
  now: Date
  settings: PromptSettings
  profile?: Profile
  style?: StyleCard
  memories?: readonly Memory[]
  summary?: string
  /** conversation-level instructions */
  instructions?: string
  assistant?: { name: string; instructions: string }
  project?: { name: string; instructions?: string }
  turn?: TurnGuidance
  /** replaces the persona (interview mode) */
  persona?: string
}

const TIME_STEP_MS = 15 * 60_000

/** "UTC+05:30" for `timeZone` at `date`. */
export function utcOffset(date: Date, timeZone: string): string {
  let minutes = 0
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date)
    const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
    const m = /GMT([+-])(\d{1,2}):?(\d{2})?/.exec(name)
    minutes = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0
  } catch {
    // unknown zone: UTC
  }
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

function safeZone(timeZone: string): string | undefined {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return undefined
  }
}

/** Stable for the whole day: date and zone. */
export function dateLine(now: Date, timeZone: string): string {
  const zone = safeZone(timeZone)
  const date = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', ...(zone ? { timeZone: zone } : {}) })
  return `Today is ${date} (${zone ?? 'UTC'}, ${utcOffset(now, zone ?? 'UTC')}).`
}

/** "Local time: about 8:00 PM." rounded down to the quarter hour so the volatile message changes rarely. */
export function timeLine(now: Date, timeZone: string): string {
  const zone = safeZone(timeZone)
  const at = new Date(Math.floor(now.getTime() / TIME_STEP_MS) * TIME_STEP_MS)
  return `Local time: about ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) })}.`
}

/** Settings the model should honour: currency, locale conventions (Indian digit grouping for en-IN), zone. */
export function localeBlock(s: PromptSettings): string {
  const lines = [`## Owner's settings`, `Time zone ${s.timezone}; locale ${s.locale}; currency ${s.currency}.`]
  const currency = s.currency.toUpperCase()
  if (currency === 'INR') {
    lines.push('Give money in ₹ by default (convert foreign prices to ₹ and say the rate is approximate unless checked). Use lakh/crore and Indian digit grouping (₹1,25,000) for large amounts.')
  } else {
    lines.push(`Give money in ${currency} by default; convert foreign prices and say the rate is approximate unless checked.`)
  }
  if (!/-US$/i.test(s.locale)) lines.push('Use metric units and day-month date order.')
  return lines.join('\n')
}

const KIND_LABEL: Record<MemoryKind, string> = {
  instruction: 'Standing instructions (follow these)',
  fact: 'Facts',
  preference: 'Preferences',
  person: 'People',
  project: 'Projects',
  goal: 'Goals',
  event: 'Dated events',
}
const KIND_ORDER: MemoryKind[] = ['instruction', 'project', 'goal', 'fact', 'preference', 'person', 'event']

/** Memories grouped by kind, instructions first. */
export function memoryBlock(memories: readonly Memory[]): string | undefined {
  if (!memories.length) return undefined
  const out = ['## Memories relevant to this message', 'Learned from earlier chats. Use them when they change the answer; do not recite them.']
  for (const kind of KIND_ORDER) {
    const items = memories.filter((m) => m.kind === kind)
    if (!items.length) continue
    out.push(`${KIND_LABEL[kind]}:`, ...items.map((m) => `- ${m.text}`))
  }
  return out.join('\n')
}

export const PROFILE_MAX_CHARS = 9000

export function profileBlock(profile: Profile | undefined, ownerName?: string): string {
  const md = profile?.markdown.trim()
  if (!md) {
    return [
      '## About the owner',
      `${ownerName ? `Name: ${ownerName}. ` : ''}No profile yet. When an answer depends on personal details you do not have, assume sensibly and say the assumption in one line.`,
    ].join('\n')
  }
  // the profile's own "## Work" headings become "### Work" so they nest under this section
  const nested = clip(md, PROFILE_MAX_CHARS).replace(/^#{1,2}\s+/gm, '### ')
  return ['## About the owner (their own profile; trust it over general assumptions)', ownerName && !md.includes(ownerName) ? `Name: ${ownerName}` : '', nested]
    .filter(Boolean)
    .join('\n')
}

export const STYLE_MAX_RULES = 12

export function styleBlock(card: StyleCard | undefined): string | undefined {
  if (!card || (!card.rules.length && !card.examples.length)) return undefined
  const out = ['## How the owner likes answers (learned from their feedback; these override the defaults above)']
  out.push(...card.rules.slice(0, STYLE_MAX_RULES).map((r) => `- ${r}`))
  const examples = card.examples.slice(0, 4)
  if (examples.length) {
    out.push('Examples:')
    for (const e of examples) {
      out.push(`- Good: ${clip(e.good, 300)}${e.bad ? `\n  Not: ${clip(e.bad, 200)}` : ''}${e.note ? `\n  (${e.note})` : ''}`)
    }
  }
  return out.join('\n')
}

const WEB_TOOLS = ['web_search', 'web_fetch', 'deep_research']

/**
 * A concrete length target. Without one, strong models drift long (eval 2026-10-16: "length" was v2's weakest score
 * before this line existed).
 */
export function lengthHint(turn: Pick<TurnGuidance, 'taskType' | 'effort'>): string {
  if (turn.effort === 'deep') return 'Length: as long as the task needs, well structured, no padding. Think it through and check your work.'
  if (turn.taskType === 'writing') return 'Length: whatever the piece needs, nothing around it.'
  if (turn.taskType === 'coding') return 'Length: the code or fix plus the minimum explanation needed to apply it.'
  if (turn.taskType === 'planning') return 'Length: the plan itself; one short line per item.'
  if (turn.taskType === 'quick' || turn.effort === 'quick') return 'Length: one to three lines.'
  return 'Length: aim for 60–180 words. Cut anything that would not change what they do.'
}

/** Turn-specific steering: task type guidance, length target, tool hints, router notes. */
export function turnBlock(turn: TurnGuidance): string {
  const lines = ['## This turn', TASK_GUIDANCE[turn.taskType], lengthHint(turn)]
  const hasWeb = turn.tools.some((t) => WEB_TOOLS.includes(t))
  if (turn.freshFacts && hasWeb) lines.push('The facts here may be newer than your training: search before answering, and cite what you used.')
  if (turn.freshFacts && !hasWeb) lines.push('You cannot browse this turn: answer from what you know, say how current it is, and flag what they should double-check.')
  if (turn.tools.includes('run_code') && (turn.taskType === 'math' || turn.taskType === 'analysis')) lines.push('Use run_code for the calculations.')
  for (const n of turn.notes ?? []) lines.push(n)
  return lines.join('\n')
}

export const SUMMARY_HEADING = '## Summary of earlier conversation'

export function summaryBlock(text: string): string {
  return `${SUMMARY_HEADING}\nOlder messages of this chat were condensed into these notes. Treat them as things you already know.\n${text.trim()}`
}

const join = (parts: (string | null | undefined)[]) =>
  parts
    .map((s) => s?.trim())
    .filter(Boolean)
    .join('\n\n')

export function stableSystemPrompt(input: PromptInput): string {
  const { assistant, project } = input
  return join([
    input.persona ?? PERSONA_V2,
    assistant ? `## Active assistant: ${assistant.name}\n${assistant.instructions.trim()}` : undefined,
    project?.instructions?.trim() ? `## Project: ${project.name}\n${project.instructions.trim()}` : project ? `## Project: ${project.name}` : undefined,
    input.instructions?.trim() ? `## Instructions for this chat\n${input.instructions.trim()}` : undefined,
    profileBlock(input.profile, input.settings.ownerName),
    styleBlock(input.style),
    localeBlock(input.settings),
    dateLine(input.now, input.settings.timezone),
  ])
}

export function volatileSystemPrompt(input: PromptInput): string {
  return join([
    timeLine(input.now, input.settings.timezone),
    input.turn ? turnBlock(input.turn) : undefined,
    memoryBlock(input.memories ?? []),
    input.summary?.trim() ? summaryBlock(input.summary) : undefined,
  ])
}

/** The two leading system messages: stable first (cacheable prefix), volatile second. */
export function buildSystemMessages(input: PromptInput): ChatMessage[] {
  return [
    { role: 'system', content: stableSystemPrompt(input) },
    { role: 'system', content: volatileSystemPrompt(input) },
  ]
}

export function promptSettings(s: Pick<BrainSettings, 'timezone' | 'locale' | 'currency' | 'ownerName'>): PromptSettings {
  return { timezone: s.timezone || 'UTC', locale: s.locale || 'en-US', currency: s.currency || 'USD', ...(s.ownerName ? { ownerName: s.ownerName } : {}) }
}
