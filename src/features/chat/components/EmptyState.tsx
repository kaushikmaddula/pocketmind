import type { ReactNode } from 'react'

const CHAT_SUGGESTIONS = [
  { title: 'Explain something', prompt: 'Explain how vaccines train the immune system, in simple terms.' },
  { title: 'Write an email', prompt: 'Help me write a friendly email asking my manager for next Friday off.' },
  { title: 'Plan my week', prompt: 'Help me plan a balanced week with work, exercise and time with friends.' },
  { title: 'Brainstorm', prompt: 'Give me 10 creative ideas for a weekend side project.' },
]

const IMAGE_SUGGESTIONS = [
  { title: 'Cozy cabin', prompt: 'A cozy wooden cabin in a snowy forest at dusk, warm light glowing in the windows' },
  { title: 'Watercolor fox', prompt: 'A watercolor painting of a red fox curled up in autumn leaves' },
  { title: 'Retro poster', prompt: 'A retro travel poster for a city on Mars, bold flat colors' },
  { title: 'Product shot', prompt: 'A minimalist studio photo of a ceramic coffee mug on a pastel background' },
]

interface EmptyStateProps {
  modelName?: string
  imageModel: boolean
  onSuggestion(prompt: string): void
  /** full-bleed row above the suggestions (the assistant picker) */
  picker?: ReactNode
  /** replaces the suggestions (e.g. a setup card) */
  children?: ReactNode
}

export function EmptyState({ modelName, imageModel, onSuggestion, picker, children }: EmptyStateProps) {
  const suggestions = imageModel ? IMAGE_SUGGESTIONS : CHAT_SUGGESTIONS
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-7 px-5 py-8 text-center">
      <div className="flex flex-col items-center gap-3">
        <img src="/logo.svg" alt="" className="size-14" draggable={false} />
        <h1 className="text-[26px] leading-tight font-semibold tracking-tight">What's on your mind?</h1>
        {modelName && <p className="-mt-1 text-[15px] text-muted">{modelName}</p>}
      </div>
      {picker && <div className="-mx-5 -mb-3 self-stretch">{picker}</div>}
      {children ?? (
        <div className="grid w-full max-w-md grid-cols-2 gap-2">
          {suggestions.map((s) => (
            <button
              key={s.title}
              type="button"
              onClick={() => onSuggestion(s.prompt)}
              className="flex min-h-11 flex-col gap-0.5 rounded-2xl border border-border bg-surface px-3.5 py-3 text-left transition active:scale-[0.98] active:bg-surface-2"
            >
              <span className="text-[15px] font-medium">{s.title}</span>
              <span className="line-clamp-2 text-[13px] leading-snug text-muted">{s.prompt}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
