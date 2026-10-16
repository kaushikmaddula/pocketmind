/**
 * The owner's "about me" profile (Markdown with `## Section` headings) and the interview that fills it.
 *
 * Interview design: POST /v1/profile/interview creates (or resumes) a normal conversation, remembers its id in harness
 * state, and posts the first question as an assistant message. The client then chats in it through /v1/chat as usual;
 * planTurn recognises the conversation and switches to the interviewer persona with the update_profile tool.
 */
import type { Profile } from '../../../shared/protocol'
import { helperText, warn, type HarnessCtx } from './helper'
import { getProfile, putProfile } from './state'
import { clip, looksSecret } from './text'

export const PROFILE_SECTIONS = [
  'Basics',
  'Work',
  'Projects',
  'Goals',
  'Routines',
  'Money & shopping',
  'Tools & devices',
  'Preferences',
  'How I like answers',
  'People',
] as const

export const PROFILE_MAX_CHARS = 12_000
const SECTION_MAX_CHARS = 2000

const heading = (line: string) => /^##\s+(.+?)\s*$/.exec(line)?.[1]?.trim()

/** Section names present in the Markdown, in order. */
export function profileSections(markdown: string): string[] {
  return markdown
    .split('\n')
    .map(heading)
    .filter((h): h is string => !!h)
}

/** Pure: replaces (or appends to) one `## Section` of the profile, creating it when missing. */
export function updateSection(markdown: string, section: string, content: string, mode: 'replace' | 'append' = 'replace'): string {
  const name = section.trim().replace(/^#+\s*/, '')
  const body = clip(content.trim(), SECTION_MAX_CHARS)
  const lines = markdown.replace(/\s+$/, '').split('\n')
  const start = lines.findIndex((l) => heading(l)?.toLowerCase() === name.toLowerCase())
  if (start < 0) {
    const prefix = markdown.trim() ? `${markdown.trim()}\n\n` : ''
    return `${prefix}## ${name}\n${body}\n`
  }
  let end = lines.findIndex((l, i) => i > start && heading(l) !== undefined)
  if (end < 0) end = lines.length
  const existing = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
  const next = mode === 'append' && existing ? `${existing}\n${body}` : body
  const out = [...lines.slice(0, start + 1), next, ...(end < lines.length ? ['', ...lines.slice(end)] : [])]
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`
}

export function validateProfileMarkdown(markdown: unknown): string {
  if (typeof markdown !== 'string') throw new Error('markdown must be a string')
  if (markdown.length > PROFILE_MAX_CHARS) throw new Error(`Profile is too long (max ${PROFILE_MAX_CHARS} characters)`)
  return markdown.replace(/\r\n/g, '\n')
}

export function applyProfileUpdate(
  ctx: HarnessCtx,
  update: { section: string; content: string; mode?: 'replace' | 'append'; done?: boolean },
): Profile {
  const current = getProfile(ctx)
  if (looksSecret(update.content)) throw new Error('That looks like a password, key or account number; the profile never stores secrets.')
  let markdown = update.content.trim() ? updateSection(current.markdown, update.section, update.content, update.mode) : current.markdown
  if (markdown.length > PROFILE_MAX_CHARS) markdown = current.markdown
  return putProfile(ctx, { markdown, updatedAt: ctx.now().getTime(), interviewDone: current.interviewDone || !!update.done })
}

export const INTERVIEW_PERSONA = `You are PocketMind, the owner's personal AI, running a short "about me" interview so that every future answer fits their real life instead of being generic. Their current profile is below.

How to run it:
- Ask ONE sharp, specific question at a time. Build on what they just said ("You mentioned two apps in progress: which one has a deadline?"). Never send a list of questions.
- After every answer that tells you something, call update_profile to save it in the right section (${PROFILE_SECTIONS.join(', ')}). Write tight bullets in neutral wording, keeping names, numbers, dates, versions and places exact. Use mode "append" to add to a section and "replace" to rewrite it when something changed. Never store passwords, keys, card/bank/ID numbers or full addresses.
- Cover, skipping anything the profile already answers: where they live and languages; work and role; current projects (name, what it is, stack, status, deadline); goals for the next 3–12 months; weekly routine and busy hours; money context they are happy to share (budget habits, currency, where they shop); tools, devices and services they use; tastes (food, travel, brands); how they like answers (length, tone, format, language, what annoys them); people who matter (optional).
- Keep each of your turns to 1–3 short lines: a brief acknowledgement (no flattery), then the next question. If they say "skip" move on; if they say "stop" or "done", finish.
- After about 12 questions, or when the main areas are covered, call update_profile with done=true, then give a 3–5 bullet recap of what you now know and tell them they can edit it any time under About me.`

const OPENER =
  "Let's set up your profile so my answers fit your life instead of being generic. One question at a time, skip anything you like.\n\nFirst: what do you do for work, and which 2–3 projects are taking most of your time right now?"

const SECTION_QUESTIONS: Record<(typeof PROFILE_SECTIONS)[number], string> = {
  Basics: 'Where are you based, and which languages do you like me to use?',
  Work: 'What do you do for work, and what does a typical week of it look like?',
  Projects: 'Which projects are you working on right now: name, what it is, and where it stands?',
  Goals: 'What are the 2–3 things you most want to get done in the next six months?',
  Routines: 'What does your usual day look like: when do you work, and when are you hard to reach?',
  'Money & shopping': 'When you buy things, what matters most (price, quality, brand), and where do you usually shop?',
  'Tools & devices': 'Which devices, apps and services do you use every day?',
  Preferences: 'Any strong tastes I should know: food, travel, brands, things you avoid?',
  'How I like answers': 'How do you like my answers: short or detailed, which tone, and what annoys you in AI answers?',
  People: 'Anyone important I should know about (family, partner, team), and anything useful about them?',
}

/** First question: the opener for an empty profile, else a question about the first missing area. */
export function staticFirstQuestion(markdown: string): string {
  if (!markdown.trim()) return OPENER
  const present = new Set(profileSections(markdown).map((s) => s.toLowerCase()))
  const missing = PROFILE_SECTIONS.find((s) => !present.has(s.toLowerCase()))
  if (!missing) return 'Your profile covers the basics. What has changed lately, in your work, projects or goals, that I should know?'
  return `Let's fill in the gaps in your profile, one question at a time.\n\n${SECTION_QUESTIONS[missing]}`
}

/** Asks the helper for a sharper first question based on what the profile lacks; falls back to the static one. */
export async function firstQuestion(ctx: HarnessCtx): Promise<string> {
  const { markdown } = getProfile(ctx)
  if (!markdown.trim()) return OPENER
  try {
    const q = await helperText(ctx, {
      feature: 'interview',
      system:
        'You help a personal AI interview its owner to complete their profile. Given the profile, write the single most useful next question about something important that is missing or vague (work, projects, goals, routines, money, tools, preferences, how they like answers). One or two short lines, friendly, specific, no preamble.',
      user: clip(markdown, 6000),
      maxTokens: 120,
      temperature: 0.4,
    })
    const clean = q.trim().replace(/^["']|["']$/g, '')
    return clean.length >= 10 && clean.length <= 400 ? clean : staticFirstQuestion(markdown)
  } catch (err) {
    warn('interview question', err)
    return staticFirstQuestion(markdown)
  }
}
