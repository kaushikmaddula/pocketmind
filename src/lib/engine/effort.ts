import type { Attachment, ModelInfo, ReasoningEffort } from '@/lib/types'

export type EffortLevel = Exclude<ReasoningEffort, 'default'>

const LEVELS: EffortLevel[] = ['low', 'medium', 'high']

/** Above this many characters a prompt is treated as non-trivial. */
export const SIMPLE_PROMPT_MAX_CHARS = 300

const HARD_WORDS =
  /\b(step[- ]by[- ]step|analy[sz]\w*|plan|plans|planning|compar\w*|prove|proof|debug\w*|design\w*|architect\w*|derive|derivation|optimi[sz]\w*|refactor\w*|algorithm\w*|evaluat\w*|trade-?offs?|pros and cons|in[- ]depth|thorough\w*|strateg\w*|calculat\w*|solve|review)\b/i
const CODE = /```|~~~|^(?: {4}|\t)\S/m
const MATH = /\$\$|\\\(|\\\[|\\(?:frac|sum|int|sqrt|lim|begin)\b|[∑∫√∞≤≥≠]|\d\s*\^\s*\d|\b[a-z]\s*\^\s*\d/i

/** Heuristic: a short, plain question needs little thinking; code, math, long or "work it out" prompts need more. */
export function isComplexPrompt(text: string, attachments?: readonly Pick<Attachment, 'kind' | 'mimeType'>[]): boolean {
  const t = text.trim()
  if (t.length > SIMPLE_PROMPT_MAX_CHARS) return true
  if (t.split('\n').length > 8) return true
  if (CODE.test(t) || MATH.test(t) || HARD_WORDS.test(t)) return true
  // reading a document is real work; a photo question usually isn't
  return !!attachments?.some((a) => a.kind === 'file' || a.mimeType === 'application/pdf')
}

/** Nearest accepted level to `wanted`, never escalating to high (the lower one on ties). */
function fitLevel(wanted: EffortLevel, allowed: readonly EffortLevel[] | undefined): EffortLevel | undefined {
  if (!allowed || allowed.includes(wanted)) return wanted
  const at = LEVELS.indexOf(wanted)
  const options = allowed.filter((l) => l !== 'high')
  options.sort((a, b) => Math.abs(LEVELS.indexOf(a) - at) - Math.abs(LEVELS.indexOf(b) - at) || LEVELS.indexOf(a) - LEVELS.indexOf(b))
  return options[0]
}

export interface PromptShape {
  text: string
  attachments?: readonly Pick<Attachment, 'kind' | 'mimeType'>[]
}

/**
 * Hybrid models that don't think unless a reasoning setting is sent (opt-in thinking), so sending none is the
 * fastest answer. Checked against OpenRouter's /models `reasoning` metadata (default_enabled: false, or a
 * default effort of 'none', and not mandatory) on 2026-10-09. Claude 3.7 / 4.x only: Claude 5+ think by default.
 */
const OPT_IN_THINKING = [
  /(^|\/)claude-(3[.-]7|4\b|(sonnet|opus|haiku)-4)/,
  /(^|\/)deepseek-(chat-v3\.1|v3\.1|v3\.2)/,
  /(^|\/)gemma-4/,
  /(^|\/)gpt-5\.[14](-mini|-nano)?(:|$)/,
  /(^|\/)grok-4\.20(:|$)/,
  /(^|\/)mistral-small-2603/,
  /(^|\/)solar-(mini4|pro-3|pro4)/,
]

/** True for hybrid models whose thinking is off unless requested. */
export function thinksOnlyWhenAsked(model: Pick<ModelInfo, 'id' | 'supportsReasoning'>): boolean {
  if (!model.supportsReasoning) return false
  const id = model.id.toLowerCase()
  return OPT_IN_THINKING.some((re) => re.test(id))
}

/**
 * Effort to send. An explicit choice is honoured when the model accepts it. "Auto" ('default' / unset) picks
 * 'medium' for complex prompts; for simple ones 'default' (no reasoning request at all) on opt-in hybrid models,
 * else 'low'. Never 'high'. undefined = send none (provider default).
 */
export function resolveEffort(
  model: Pick<ModelInfo, 'id' | 'provider' | 'supportsReasoning' | 'reasoningEfforts'>,
  chosen: ReasoningEffort | undefined,
  prompt: PromptShape,
): ReasoningEffort | undefined {
  if (!model.supportsReasoning) return undefined
  if (chosen && chosen !== 'default') return !model.reasoningEfforts || model.reasoningEfforts.includes(chosen) ? chosen : undefined
  const complex = isComplexPrompt(prompt.text, prompt.attachments)
  if (!complex && thinksOnlyWhenAsked(model)) return 'default'
  // Some Grok reasoning models reject any effort and the provider then re-sends without it: a wasted round trip.
  if (model.provider === 'xai' && !model.reasoningEfforts) return undefined
  return fitLevel(complex ? 'medium' : 'low', model.reasoningEfforts)
}

const NOT_REASONING_ONLY = /non-reasoning|-chat\b|instruct/
const REASONING_ONLY = /(^|[/:])o[1-9](\b|-)|gpt-5|deepseek-r1|(^|[-/])r1(\b|-)|qwq|thinking|reasoning|magistral|grok-3-mini|grok-4(?!.*fast)/

/** Models that always think before answering (no way to turn it off), so the first byte can take a while. */
export function isReasoningOnly(model: Pick<ModelInfo, 'id' | 'supportsReasoning'>): boolean {
  if (!model.supportsReasoning || thinksOnlyWhenAsked(model)) return false
  const id = model.id.toLowerCase()
  return !NOT_REASONING_ONLY.test(id) && REASONING_ONLY.test(id)
}
/** How long a stream may stay silent before it counts as stalled. */
export function idleTimeoutFor(
  model: Pick<ModelInfo, 'id' | 'kind' | 'outputModalities' | 'supportsReasoning'>,
  effort: ReasoningEffort | undefined,
): number {
  if (model.kind === 'image' || model.outputModalities.includes('image')) return 180_000
  if (effort === 'medium' || effort === 'high' || isReasoningOnly(model)) return 90_000
  return 45_000
}
