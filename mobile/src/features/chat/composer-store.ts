/** Per-conversation preferences and drafts. A mode overlays the user's ordinary chat choices. */
import type { ChatOptions, Effort, MeResponse } from '@shared/protocol'
import { create } from 'zustand'
import { FLASH_MODEL } from '@/features/models/flash'
import { kv } from '@/lib/kv'

export interface ComposerOptions {
  effort: Effort
  /** Explicit preference for this chat. Otherwise use the owner's search setting. */
  webSearch?: 'on' | 'off'
  research: boolean
  verify: boolean
  incognito: boolean
  assistantId?: string
  projectId?: string
}

export const DEFAULT_OPTIONS: ComposerOptions = { effort: 'auto', research: false, verify: false, incognito: false }

export function chatCapabilities(me?: MeResponse) {
  const features = new Set(me?.features)
  return {
    research: features.has('research'),
    search: features.has('web_search') || features.has('research'),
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
  move: (from, to) => {
    if (from === to) return
    // A follow-up typed while the first reply streams belongs to the resulting conversation.
    const draft = getDraft(from)
    if (draft) {
      if (!get().get(from).incognito) setDraft(to, draft)
      setDraft(from, '')
    }
    set((s) => {
      const opts = s.options[from]
      if (!opts) return s
      const options = { ...s.options, [to]: opts }
      delete options[from]
      return { options }
    })
  },
}))

export function useComposerOptions(key: string): ComposerOptions {
  return useComposer((s) => s.options[key] ?? DEFAULT_OPTIONS)
}

/** Deep research is an explicit opt-in. Leaving it restores the chat's previous preference. */
export function searchForChat(o: ComposerOptions, saved?: ChatOptions['webSearch']): 'on' | 'off' {
  if (o.research) return 'on'
  return o.webSearch ?? (o.incognito || saved === 'off' ? 'off' : 'on')
}

export function toChatOptions(o: ComposerOptions, saved?: ChatOptions['webSearch']): ChatOptions {
  return {
    model: FLASH_MODEL,
    effort: o.research ? 'deep' : o.effort,
    webSearch: searchForChat(o, saved),
    incognito: o.incognito || undefined,
    verify: o.verify || undefined,
    research: o.research || undefined,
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
