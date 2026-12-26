/** Per-conversation preferences and drafts. A mode overlays the user's ordinary chat choices. */
import type { ChatOptions, Effort, MeResponse } from '@shared/protocol'
import { create } from 'zustand'
import { kv } from '@/lib/kv'

export interface ComposerOptions {
  model: string
  effort: Effort
  /** Omit the override to honor the owner's settings, including "Never". */
  webSearch?: 'auto' | 'on' | 'off'
  council: string[]
  research: boolean
  verify: boolean
  incognito: boolean
  assistantId?: string
  projectId?: string
}

export const DEFAULT_OPTIONS: ComposerOptions = { model: 'auto', effort: 'auto', council: [], research: false, verify: false, incognito: false }

export function chatCapabilities(me?: MeResponse) {
  const features = new Set(me?.features)
  return {
    research: features.has('research'),
    search: features.has('web_search') || features.has('research'),
    council: features.has('council') || (features.has('module:agents') && features.has('langgraph')),
    projectMemory: features.has('project_memory'),
  }
}

interface ComposerState {
  options: Record<string, ComposerOptions>
  get(key: string): ComposerOptions
  set(key: string, patch: Partial<ComposerOptions>): void
  move(from: string, to: string): void
}

export const useComposer = create<ComposerState>((set, get) => ({
  options: {},
  get: (key) => get().options[key] ?? DEFAULT_OPTIONS,
  set: (key, patch) => {
    if (patch.incognito) setDraft(key, '')
    set((s) => ({ options: { ...s.options, [key]: { ...(s.options[key] ?? DEFAULT_OPTIONS), ...patch } } }))
  },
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
  const council = !o.research && o.council.length >= 2 ? o.council : undefined
  return {
    model: o.model,
    effort: o.research ? 'deep' : o.effort,
    // Research explicitly opts in to search. Council members do not get browsing tools.
    webSearch: o.research ? 'on' : council ? 'off' : o.webSearch ?? (o.incognito ? 'off' : undefined),
    incognito: o.incognito || undefined,
    verify: o.verify || undefined,
    research: o.research || undefined,
    council,
    assistantId: o.assistantId,
    projectId: o.projectId,
  }
}

const draftKey = (key: string) => `pm.draft.${key}`

export function getDraft(key: string): string {
  return kv.get<string>(draftKey(key), '')
}

export function setDraft(key: string, text: string): void {
  if (text && !useComposer.getState().get(key).incognito) kv.set(draftKey(key), text)
  else kv.remove(draftKey(key))
}

export const EFFORT_LABELS: Record<Effort, string> = { auto: 'Auto', quick: 'Quick', balanced: 'Balanced', deep: 'Deep' }
export const EFFORT_HINTS: Record<Effort, string> = {
  auto: 'Use your defaults',
  quick: 'A fast answer',
  balanced: 'Use tools as needed',
  deep: 'Plan, investigate and check the answer',
}
