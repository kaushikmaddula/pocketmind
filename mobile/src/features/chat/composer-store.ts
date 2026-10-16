/**
 * Per-chat composer state: draft text (survives navigation and restarts) and the turn options
 * (model, effort, web search, council, incognito, assistant, project).
 */
import type { ChatOptions, Effort } from '@shared/protocol'
import { create } from 'zustand'
import { kv } from '@/lib/kv'

export interface ComposerOptions {
  model: string
  effort: Effort
  webSearch: 'auto' | 'on' | 'off'
  /** 2–4 model ids; empty = off */
  council: string[]
  incognito: boolean
  assistantId?: string
  projectId?: string
}

export const DEFAULT_OPTIONS: ComposerOptions = { model: 'auto', effort: 'auto', webSearch: 'auto', council: [], incognito: false }

interface ComposerState {
  options: Record<string, ComposerOptions>
  get(key: string): ComposerOptions
  set(key: string, patch: Partial<ComposerOptions>): void
  /** a new chat became a real one: carry its options over */
  move(from: string, to: string): void
}

export const useComposer = create<ComposerState>((set, get) => ({
  options: {},
  get: (key) => get().options[key] ?? DEFAULT_OPTIONS,
  set: (key, patch) => set((s) => ({ options: { ...s.options, [key]: { ...(s.options[key] ?? DEFAULT_OPTIONS), ...patch } } })),
  move: (from, to) =>
    set((s) => {
      const opts = s.options[from]
      if (!opts || from === to) return s
      const options = { ...s.options, [to]: opts }
      delete options[from]
      return { options }
    }),
}))

export function useComposerOptions(key: string): ComposerOptions {
  return useComposer((s) => s.options[key] ?? DEFAULT_OPTIONS)
}

export function toChatOptions(o: ComposerOptions): ChatOptions {
  return {
    model: o.model,
    effort: o.effort,
    webSearch: o.webSearch,
    incognito: o.incognito || undefined,
    council: o.council.length >= 2 ? o.council : undefined,
    assistantId: o.assistantId,
    projectId: o.projectId,
  }
}

const draftKey = (key: string) => `pm.draft.${key}`

export function getDraft(key: string): string {
  return kv.get<string>(draftKey(key), '')
}

export function setDraft(key: string, text: string): void {
  if (text) kv.set(draftKey(key), text)
  else kv.remove(draftKey(key))
}

export const EFFORT_LABELS: Record<Effort, string> = { auto: 'Auto', quick: 'Quick', balanced: 'Balanced', deep: 'Deep' }
export const EFFORT_HINTS: Record<Effort, string> = {
  auto: 'The Brain decides',
  quick: 'Fast, one shot',
  balanced: 'Can use tools',
  deep: 'Plans, uses agents and checks itself',
}
