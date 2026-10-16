/**
 * Verification: a critic from a different model family than the writer checks the draft against the question, the
 * tool outputs and the owner's profile. Only "major" issues trigger a rewrite, which the writer model does (so the
 * answer keeps its voice), fixing exactly the listed problems.
 */
import type { ChatMessage, LoopResult, TurnInput, TurnPlan, VerifyResult } from '../contracts'
import { helperJson, helperText, modelFamily, warn, type HarnessCtx } from './helper'
import { getProfile } from './state'
import { asArray, asString, clip, isRecord } from './text'

/** Critics to fall back on when settings.criticModel shares the writer's family. Different families, decent price. */
export const CRITIC_ALTERNATES = ['openai/gpt-6.1-sol', 'google/gemini-3.8-flash', 'anthropic/claude-sonnet-5.5', 'deepseek/deepseek-v4-pro']

export function pickCritic(writer: string, preferred: string | undefined): string {
  const family = modelFamily(writer)
  if (preferred && modelFamily(preferred) !== family) return preferred
  return CRITIC_ALTERNATES.find((m) => modelFamily(m) !== family) ?? preferred ?? CRITIC_ALTERNATES[0]!
}

export const CRITIC_SYSTEM_PROMPT = `You are a strict reviewer of answers written by a personal AI assistant for its owner. You get the owner's question (with recent context), what the owner's profile says about them, the evidence the assistant gathered with tools, and the draft answer.

Find real problems only:
- wrong_fact: a claim contradicted by the evidence or by well-established knowledge; a stale fact presented as current
- unsupported: a specific number, price, date or quote that is not in the evidence and is presented as checked fact
- math: an arithmetic or logic error (recompute every number that matters)
- unanswered: a part of the question that is ignored or dodged
- generic: advice that ignores the owner's stated situation (location, budget, stack, constraints) when it clearly matters, or filler/hedging instead of a recommendation
- missing_caveat: a risk that would change what they do (money, health, legal, safety, data loss) and is not mentioned
- format: much too long or too short for the question

Severity: "major" if it makes the answer wrong, misleading, or clearly worse for the owner; otherwise "minor". Do not flag style preferences, and do not invent problems: a good answer gets {"verdict":"pass","issues":[]}.

Return JSON: {"verdict":"pass"|"revise","issues":[{"type":"…","severity":"major"|"minor","detail":"what is wrong, specifically","fix":"what the corrected answer should say or do"}]}`

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'issues'],
  properties: {
    verdict: { type: 'string', enum: ['pass', 'revise'] },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'severity', 'detail', 'fix'],
        properties: {
          type: { type: 'string', enum: ['wrong_fact', 'unsupported', 'math', 'unanswered', 'generic', 'missing_caveat', 'format'] },
          severity: { type: 'string', enum: ['major', 'minor'] },
          detail: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
  },
}

export interface CriticIssue {
  type: string
  severity: 'major' | 'minor'
  detail: string
  fix: string
}

const EVIDENCE_MAX = 12_000
const DRAFT_MAX = 14_000

/** Tool outputs from the loop transcript (what the writer saw), newest last, clipped to a budget. */
export function evidenceFrom(transcript: readonly ChatMessage[]): string {
  const calls = new Map<string, string>()
  for (const m of transcript) {
    if (m.role === 'assistant' && m.tool_calls) for (const c of m.tool_calls) calls.set(c.id, `${c.function.name}(${clip(c.function.arguments, 200)})`)
  }
  const blocks: string[] = []
  for (const m of transcript) {
    if (m.role !== 'tool') continue
    blocks.push(`### ${calls.get(m.tool_call_id) ?? 'tool'}\n${clip(m.content, 3000)}`)
  }
  let out = ''
  for (const b of blocks.reverse()) {
    if (out.length + b.length > EVIDENCE_MAX) break
    out = `${b}\n\n${out}`
  }
  return out.trim()
}

export function buildCriticInput(input: Pick<TurnInput, 'history' | 'userText'>, profile: string, evidence: string, draft: string, today: string): string {
  const recent = input.history
    .slice(0, -1)
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'Owner' : 'Assistant'}: ${clip(m.text, 600)}`)
  return [
    `Today: ${today}`,
    recent.length ? `<recent_turns>\n${recent.join('\n')}\n</recent_turns>` : '',
    `<question>\n${clip(input.userText, 4000)}\n</question>`,
    `<owner_profile>\n${profile ? clip(profile, 2500) : '(empty)'}\n</owner_profile>`,
    `<evidence>\n${evidence || '(no tools were used)'}\n</evidence>`,
    `<draft_answer>\n${clip(draft, DRAFT_MAX)}\n</draft_answer>`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function parseCritic(raw: unknown): { verdict: 'pass' | 'revise'; issues: CriticIssue[] } {
  if (!isRecord(raw)) return { verdict: 'pass', issues: [] }
  const issues: CriticIssue[] = []
  for (const item of asArray(raw.issues)) {
    if (!isRecord(item)) continue
    const detail = asString(item.detail)?.trim()
    if (!detail) continue
    issues.push({
      type: asString(item.type) ?? 'other',
      severity: item.severity === 'major' ? 'major' : 'minor',
      detail: clip(detail, 400),
      fix: clip(asString(item.fix)?.trim() ?? '', 400),
    })
  }
  const verdict = raw.verdict === 'revise' && issues.some((i) => i.severity === 'major') ? 'revise' : 'pass'
  return { verdict, issues }
}

export const REVISE_INSTRUCTIONS = `A reviewer found problems in your draft answer. Rewrite the full answer, fixing exactly these problems and keeping everything that was right (structure, tone, length, sources). Do not mention the review, the draft or that anything was corrected. Output only the new answer.`

/** Shortest drafts worth checking; below this the critic costs more than it saves. */
const MIN_DRAFT_CHARS = 120

export async function verifyDraft(input: TurnInput, plan: TurnPlan, draft: LoopResult, ctx: HarnessCtx): Promise<VerifyResult> {
  const text = draft.text.trim()
  if (text.length < MIN_DRAFT_CHARS) return { ok: true, issues: [] }
  const s = ctx.settings()
  const critic = pickCritic(draft.model || plan.model, s.criticModel)
  const evidence = evidenceFrom(draft.transcript)
  const profile = getProfile(ctx).markdown
  const today = ctx.now().toISOString().slice(0, 10)

  let parsed: ReturnType<typeof parseCritic>
  try {
    const raw = await helperJson<Record<string, unknown>>(ctx, {
      feature: 'critic',
      model: critic,
      system: CRITIC_SYSTEM_PROMPT,
      user: buildCriticInput(input, profile, evidence, text, today),
      schemaName: 'review',
      schema: SCHEMA,
      maxTokens: 3000,
      reasoning: { effort: 'low', exclude: true },
    })
    parsed = parseCritic(raw)
  } catch (err) {
    warn('critic', err)
    return { ok: true, issues: [] }
  }
  const issues = parsed.issues.map((i) => `${i.severity === 'major' ? '⚠️ ' : ''}${i.detail}${i.fix ? ` → ${i.fix}` : ''}`)
  if (parsed.verdict === 'pass') return { ok: true, issues }

  const major = parsed.issues.filter((i) => i.severity === 'major')
  try {
    const revised = await helperText(ctx, {
      feature: 'critic',
      model: draft.model || plan.model,
      system: `${plan.system.map((m) => (m.role === 'system' ? m.content : '')).join('\n\n')}\n\n${REVISE_INSTRUCTIONS}`,
      user: [
        `<question>\n${clip(input.userText, 4000)}\n</question>`,
        evidence ? `<evidence>\n${evidence}\n</evidence>` : '',
        `<draft_answer>\n${clip(text, DRAFT_MAX)}\n</draft_answer>`,
        `<problems>\n${major.map((i, n) => `${n + 1}. [${i.type}] ${i.detail}${i.fix ? `\n   Fix: ${i.fix}` : ''}`).join('\n')}\n</problems>`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      maxTokens: Math.max(plan.maxTokens ?? 4000, 2000),
      temperature: 0.3,
      reasoning: { effort: 'low', exclude: true },
    })
    // an empty or cut-off rewrite is worse than the draft; a shorter one is often the fix (the draft was padded)
    if (revised.trim().length < 12 || /^(i |sorry|as an ai)/i.test(revised.trim())) return { ok: true, issues }
    return { ok: false, issues, revised: revised.trim() }
  } catch (err) {
    warn('revision', err)
    return { ok: true, issues }
  }
}
