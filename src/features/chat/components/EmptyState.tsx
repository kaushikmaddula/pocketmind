import type { ReactNode } from 'react'

interface Suggestion {
  title: string
  hint: string
  prompt: string
}

const CHAT_SUGGESTIONS: Suggestion[] = [
  { title: 'Explain something', hint: 'like how vaccines work', prompt: 'Explain how vaccines train the immune system, in simple terms.' },
  { title: 'Write an email', hint: 'asking for a day off', prompt: 'Help me write a friendly email asking my manager for next Friday off.' },
  { title: 'Plan my week', hint: 'work, exercise and friends', prompt: 'Help me plan a balanced week with work, exercise and time with friends.' },
  { title: 'Brainstorm', hint: 'weekend project ideas', prompt: 'Give me 10 creative ideas for a weekend side project.' },
]

const IMAGE_SUGGESTIONS: Suggestion[] = [
  { title: 'Cozy cabin', hint: 'in a snowy forest at dusk', prompt: 'A cozy wooden cabin in a snowy forest at dusk, warm light glowing in the windows' },
  { title: 'Watercolor fox', hint: 'in autumn leaves', prompt: 'A watercolor painting of a red fox curled up in autumn leaves' },
  { title: 'Retro poster', hint: 'for a city on Mars', prompt: 'A retro travel poster for a city on Mars, bold flat colors' },
  { title: 'Product shot', hint: 'a ceramic mug on pastel', prompt: 'A minimalist studio photo of a ceramic coffee mug on a pastel background' },
]

interface EmptyStateProps {
  imageModel: boolean
  /** full-bleed row under the greeting (the assistant picker) */
  picker?: ReactNode
  /** e.g. a setup card */
  children?: ReactNode
}

export function EmptyState({ imageModel, picker, children }: EmptyStateProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 px-5 py-8 text-center">
      <h1 className="text-[26px] leading-tight font-semibold tracking-tight">{imageModel ? 'What should I create?' : 'What can I help with?'}</h1>
      {picker && <div className="-mx-5 self-stretch">{picker}</div>}
      {children}
    </div>
  )
}

/** Horizontally scrolling starter prompts that sit just above the composer. */
export function SuggestionRow({ imageModel, onPick }: { imageModel: boolean; onPick(prompt: string): void }) {
  const suggestions = imageModel ? IMAGE_SUGGESTIONS : CHAT_SUGGESTIONS
  return (
    <div className="animate-fade-up no-scrollbar shrink-0 snap-x snap-proximity scroll-px-3 overflow-x-auto overscroll-x-contain">
      <div role="group" aria-label="Suggestions" className="flex w-max gap-2 px-3 pt-1 pb-1.5">
        {suggestions.map((s) => (
          <button
            key={s.title}
            type="button"
            onClick={() => onPick(s.prompt)}
            className="flex min-h-11 shrink-0 snap-start flex-col items-start justify-center rounded-2xl border border-border bg-bg px-4 py-2.5 text-left transition active:scale-[0.98] hover:bg-surface dark:border-transparent dark:bg-surface dark:hover:bg-surface-2"
          >
            <span className="text-[15px] leading-snug font-medium">{s.title}</span>
            <span className="text-[13px] leading-snug text-muted">{s.hint}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
