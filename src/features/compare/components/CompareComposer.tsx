import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from 'react'
import { ArrowUp, Square } from 'lucide-react'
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

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    // An empty box is one line. Chrome can still report the old text's scrollHeight right after clearing it.
    if (!text) {
      el.style.height = ''
      el.style.overflowY = 'hidden'
      return
    }
    autoGrow(el, MAX_INPUT_PX)
  }, [text])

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
      <div
        className={cn(
          'flex items-end gap-1 rounded-[28px] border border-border bg-bg p-1 shadow-soft dark:border-transparent dark:bg-surface dark:shadow-none',
          keyboardOpen ? 'mb-1.5' : 'mb-2',
        )}
      >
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
        <button
          type="button"
          aria-label={running ? 'Stop all' : 'Send to all'}
          title={running ? 'Stop all' : 'Send to all'}
          disabled={!running && !canSend}
          onMouseDown={keepFocus}
          onClick={running ? onStop : send}
          className="group flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-default"
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-text text-bg transition duration-150 group-active:scale-90 group-disabled:bg-surface-2 group-disabled:text-muted">
            {running ? <Square className="size-3.5 fill-current" strokeWidth={0} /> : <ArrowUp className="size-5" strokeWidth={2.5} />}
          </span>
        </button>
      </div>
    </div>
  )
}
