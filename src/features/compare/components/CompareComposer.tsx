import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useFinePointer } from '@/features/chat/hooks/useMediaQuery'
import { autoGrow, moveCaretToEnd } from '@/features/chat/textarea'

/** ~6 lines of 24px text + vertical padding */
const MAX_INPUT_PX = 6 * 24 + 20

export interface CompareComposerHandle {
  setText(text: string): void
  focus(): void
}

interface CompareComposerProps {
  ref?: Ref<CompareComposerHandle>
  modelCount: number
  disabled: boolean
  running: boolean
  keyboardOpen: boolean
  onSend(text: string): void
  onStop(): void
}

/** Keeps focus (and the iOS keyboard) on the textarea when tapping send/stop. */
const keepFocus = (e: MouseEvent) => e.preventDefault()

export function CompareComposer({ ref, modelCount, disabled, running, keyboardOpen, onSend, onStop }: CompareComposerProps) {
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const finePointer = useFinePointer()

  useImperativeHandle(
    ref,
    () => ({
      setText(value) {
        setText(value)
        textareaRef.current?.focus()
        requestAnimationFrame(() => moveCaretToEnd(textareaRef.current))
      },
      focus() {
        textareaRef.current?.focus()
      },
    }),
    [],
  )

  useLayoutEffect(() => autoGrow(textareaRef.current, MAX_INPUT_PX), [text])

  const canSend = !!text.trim() && !disabled && !running

  const send = () => {
    if (!canSend) return
    onSend(text.trim())
    setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && finePointer) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className={cn('mx-auto w-full max-w-3xl shrink-0 px-3 pt-1', !keyboardOpen && 'pb-safe')}>
      <div className="mb-2 flex items-end gap-1 rounded-[26px] border border-border bg-surface p-1 transition-colors focus-within:border-accent/50">
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          disabled={disabled}
          aria-label="Prompt"
          placeholder={modelCount >= 2 ? `Ask ${modelCount} models…` : 'Ask…'}
          enterKeyHint={finePointer ? 'send' : 'enter'}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-[16px] leading-6 text-text outline-none placeholder:text-muted disabled:opacity-60"
        />
        {running ? (
          <IconButton label="Stop all" variant="filled" icon={<Square className="size-4 fill-current" />} onMouseDown={keepFocus} onClick={onStop} />
        ) : (
          <IconButton
            label="Send to all"
            variant="accent"
            disabled={!canSend}
            icon={<ArrowUp className="size-5" strokeWidth={2.5} />}
            onMouseDown={keepFocus}
            onClick={send}
          />
        )}
      </div>
    </div>
  )
}
