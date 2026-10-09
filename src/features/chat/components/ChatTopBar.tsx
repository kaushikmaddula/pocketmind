import { ChevronDown, Ellipsis, EyeOff, Menu, SquarePen } from 'lucide-react'
import { IconButton, TopBar } from '@/components/ui'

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
  return (
    <TopBar
      left={
        <>
          <IconButton label="Chats" icon={<Menu className="size-[22px]" />} onClick={onOpenHistory} />
          {/* balances the two buttons on the right so the title stays centered */}
          <span className="size-11 shrink-0" aria-hidden />
        </>
      }
      title={
        <button
          type="button"
          onClick={onOpenModelPicker}
          aria-label={`Model: ${modelName}. Change model`}
          className="mx-auto flex h-12 max-w-full flex-col items-center justify-center rounded-xl px-3 transition active:bg-surface-2"
        >
          <span className="flex max-w-full items-center gap-1 text-[16px] leading-tight font-semibold">
            <span className="truncate">{modelName}</span>
            <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
          </span>
          {(subtitle || incognito) && (
            <span className="flex max-w-full items-center gap-1 text-xs leading-tight font-normal text-muted">
              {incognito && <EyeOff className="size-3 shrink-0" aria-hidden />}
              <span className="truncate">{[subtitle, incognito && 'Incognito'].filter(Boolean).join(' · ')}</span>
            </span>
          )}
        </button>
      }
      right={
        <>
          <IconButton label="New chat" icon={<SquarePen className="size-5" />} onClick={onNewChat} />
          <IconButton label="Chat settings" icon={<Ellipsis className="size-5" />} onClick={onOpenSettings} />
        </>
      }
    />
  )
}
