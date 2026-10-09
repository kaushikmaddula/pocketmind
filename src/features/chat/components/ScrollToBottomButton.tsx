import { ArrowDown } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Round "jump to the end" button, centered just above the composer. */
export function ScrollToBottomButton({ visible, onClick }: { visible: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label="Scroll to bottom"
      tabIndex={visible ? 0 : -1}
      aria-hidden={!visible}
      onClick={onClick}
      className={cn(
        'absolute bottom-[calc(var(--dock-h,0px)+0.75rem)] left-1/2 z-10 flex size-9 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-bg text-text shadow-soft transition duration-200 ease-out after:absolute after:-inset-1 active:scale-95 dark:bg-surface',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0',
      )}
    >
      <ArrowDown className="size-[18px]" strokeWidth={2.25} />
    </button>
  )
}
