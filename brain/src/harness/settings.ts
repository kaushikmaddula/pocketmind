/**
 * Default model table the harness contributes to BrainSettings. Checked against the live OpenRouter catalog on
 * 2026-10-16 (all ids exist and accept tools + JSON output). The owner can change any of them in Settings.
 */
import type { BrainSettings, TaskType } from '../../../shared/protocol'

export const DEFAULT_ROUTING: Record<TaskType, string> = {
  chat: 'anthropic/claude-sonnet-5.5',
  quick: 'anthropic/claude-haiku-5.5',
  coding: 'anthropic/claude-sonnet-5.5',
  research: 'openai/gpt-6.1-sol',
  writing: 'anthropic/claude-sonnet-5.5',
  analysis: 'openai/gpt-6.1-sol',
  vision: 'google/gemini-3.8-flash',
  image: 'google/gemini-nano-banana-2.1',
  math: 'openai/gpt-6.1-sol',
  planning: 'anthropic/claude-sonnet-5.5',
}

export const HARNESS_DEFAULT_SETTINGS: Partial<BrainSettings> = {
  memoryEnabled: true,
  autoLearn: true,
  routing: DEFAULT_ROUTING,
  /** cheapest fast model that reliably follows JSON schemas in live tests (router ≈ 1 s) */
  helperModel: 'openai/gpt-6-luna',
  /** a different family from the default writers (Anthropic); verify.ts swaps it if the writer is also Google */
  criticModel: 'google/gemini-3.8-flash',
}
