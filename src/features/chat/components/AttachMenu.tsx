import { useEffect, type ComponentType } from 'react'
import { Camera, FileCode, FileText, Images } from 'lucide-react'
import type { AttachSource } from '../attachments'

const ITEMS: Record<AttachSource, { label: string; icon: ComponentType<{ className?: string }> }> = {
  camera: { label: 'Camera', icon: Camera },
  photos: { label: 'Photos', icon: Images },
  pdf: { label: 'PDF', icon: FileText },
  text: { label: 'Text file', icon: FileCode },
}

interface AttachMenuProps {
  options: AttachSource[]
  onPick(source: AttachSource): void
  onClose(): void
}

export function AttachMenu({ options, onPick, onClose }: AttachMenuProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} aria-hidden />
      <div
        role="menu"
        aria-label="Add attachment"
        className="animate-fade-up absolute bottom-full left-0 z-40 mb-2 w-52 rounded-2xl border border-border bg-bg p-1.5 shadow-soft dark:bg-surface"
      >
        {options.map((source) => {
          const { label, icon: Icon } = ITEMS[source]
          return (
            <button
              key={source}
              type="button"
              role="menuitem"
              onClick={() => onPick(source)}
              className="flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition active:bg-surface hover:bg-surface dark:active:bg-surface-2 dark:hover:bg-surface-2"
            >
              <Icon className="size-5 text-muted" />
              {label}
            </button>
          )
        })}
      </div>
    </>
  )
}
