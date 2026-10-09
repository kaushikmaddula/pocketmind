import { ChevronDown, Ellipsis, EyeOff, Menu, SquarePen } from 'lucide-react'
import { IconButton } from '@/components/ui'

interface ChatTopBarProps {
  modelName: string
  subtitle?: string
  incognito: boolean
  onOpenHistory(): void
  onOpenModelPicker(): void
  onNewChat(): void
  onOpenSettings(): void
}

export function ChatTopBar({ modelName, subtitle, incognito, onOpenHistory, onOpenModelPicker, onNewChat, onOpenSettings }: ChatTopBarProps) {
  const detail = [subtitle, incognito && 'Incognito'].filter(Boolean).join(' · ')
  return (
    <header className="z-20 shrink-0 bg-bg pt-safe">
      <div className="flex h-14 items-center px-1.5">
        <IconButton label="Chats" icon={<Menu className="size-[22px]" />} onClick={onOpenHistory} />
        {/* balances the two buttons on the right so the title stays centered */}
        <span className="size-11 shrink-0" aria-hidden />
        <div className="flex min-w-0 flex-1 justify-center">
          <button
            type="button"
            onClick={onOpenModelPicker}
            aria-label={`Model: ${modelName}. Change model`}
            className="flex h-11 max-w-full min-w-0 flex-col items-center justify-center rounded-xl px-2.5 transition active:bg-surface hover:bg-surface"
          >
            <span className="flex max-w-full items-center gap-0.5 text-[17px] leading-tight font-semibold">
              <span className="truncate">{modelName}</span>
              <ChevronDown className="size-4 shrink-0 text-muted" strokeWidth={2.5} aria-hidden />
            </span>
            {detail && (
              <span className="flex max-w-full items-center gap-1 text-[12px] leading-tight text-muted">
                {incognito && <EyeOff className="size-3 shrink-0" aria-hidden />}
                <span className="truncate">{detail}</span>
              </span>
            )}
          </button>
        </div>
        <IconButton label="New chat" icon={<SquarePen className="size-5" />} onClick={onNewChat} />
        <IconButton label="Chat settings" icon={<Ellipsis className="size-5" />} onClick={onOpenSettings} />
      </div>
    </header>
  )
}
