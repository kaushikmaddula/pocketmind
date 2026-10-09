import { create } from 'zustand'
import { CheckCircle2, Info, XCircle } from 'lucide-react'
import { cn } from '@/lib/cn'

type ToastKind = 'info' | 'success' | 'error'

interface ToastItem {
  id: number
  message: string
  kind: ToastKind
  action?: { label: string; onClick(): void }
}

interface ToastStore {
  items: ToastItem[]
  push(item: ToastItem): void
  dismiss(id: number): void
}

const useToasts = create<ToastStore>((set) => ({
  items: [],
  push: (item) => set((s) => ({ items: [...s.items.slice(-2), item] })),
  dismiss: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}))

let nextId = 1

export function toast(
  message: string,
  opts: { kind?: ToastKind; action?: { label: string; onClick(): void }; durationMs?: number } = {},
): void {
  const id = nextId++
  useToasts.getState().push({ id, message, kind: opts.kind ?? 'info', action: opts.action })
  setTimeout(() => useToasts.getState().dismiss(id), opts.durationMs ?? (opts.kind === 'error' ? 5000 : 2800))
}

const icons = { info: Info, success: CheckCircle2, error: XCircle }

export function Toaster() {
  const items = useToasts((s) => s.items)
  const dismiss = useToasts((s) => s.dismiss)
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 px-4 pt-safe" aria-live="polite">
      {items.map((t) => {
        const Icon = icons[t.kind]
        return (
          <div
            key={t.id}
            className="pointer-events-auto mt-2 flex max-w-md min-w-0 items-center gap-2.5 rounded-2xl border border-border bg-surface py-2.5 pr-3 pl-3.5 shadow-soft transition duration-200 ease-out starting:-translate-y-2 starting:opacity-0"
          >
            <Icon className={cn('size-[18px] shrink-0', t.kind === 'error' ? 'text-danger' : t.kind === 'success' ? 'text-success' : 'text-muted')} />
            <p className="min-w-0 flex-1 text-[15px] leading-snug">{t.message}</p>
            {t.action && (
              <button
                type="button"
                className="-my-2.5 -mr-1 h-11 shrink-0 rounded-lg px-2 text-[15px] font-semibold text-text active:bg-text/8"
                onClick={() => {
                  t.action!.onClick()
                  dismiss(t.id)
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
