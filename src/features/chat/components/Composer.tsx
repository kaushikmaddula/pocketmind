import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { ArrowUp, Plus, Square, TriangleAlert, WifiOff } from 'lucide-react'
import type { Attachment, ModelInfo, ReasoningEffort } from '@/lib/types'
import { cn } from '@/lib/cn'
import { warmProvider } from '@/lib/engine/warm'
import { newId } from '@/lib/id'
import { IconButton, toast } from '@/components/ui'
import { PromptMenu } from '@/features/assistants/PromptMenu'
import { SearchToggle } from '@/features/search/SearchToggle'
import {
  attachOptions,
  compatibilityWarning,
  composeMessageText,
  looksBinary,
  MAX_PDF_BYTES,
  MAX_TEXT_FILE_BYTES,
  TEXT_FILE_ACCEPT,
  unreadableKinds,
  type AttachSource,
  type TextFileDraft,
} from '../attachments'
import { getDraft, setDraft } from '../chatStore'
import { useFinePointer } from '../hooks/useMediaQuery'
import { prepareImage } from '../imageResize'
import { autoGrow, moveCaretToEnd } from '../textarea'
import { AttachMenu } from './AttachMenu'
import { ThinkingPicker } from './ThinkingPicker'
import { AttachmentTray } from './AttachmentTray'

/** ~8 lines of 24px text + vertical padding */
const MAX_INPUT_PX = 8 * 24 + 16

export interface ComposerHandle {
  setText(text: string): void
  focus(): void
  hasFocus(): boolean
}

export interface ComposerProps {
  ref?: Ref<ComposerHandle>
  /** drafts survive navigation; 'new' for the new-chat screen */
  draftKey: string
  model: ModelInfo | undefined
  modelName: string
  /** attachment kinds already in this conversation (for the "can't see" warning) */
  historyKinds: Attachment['kind'][]
  streaming: boolean
  online: boolean
  /** no usable model (setup card is shown instead) */
  disabled: boolean
  keyboardOpen: boolean
  webSearch: boolean
  onWebSearchChange(enabled: boolean): void
  /** current thinking level ('default' = Auto) */
  effort: ReasoningEffort
  /** levels the model accepts; empty hides the thinking pill */
  effortOptions: ReasoningEffort[]
  onEffortChange(effort: ReasoningEffort): void
  onSend(text: string, attachments: Attachment[]): void
  onStop(): void
}

/** Keeps focus (and the iOS keyboard) on the textarea when tapping send/stop. */
const keepFocus = (e: MouseEvent) => e.preventDefault()

/** ChatGPT's high-contrast round send/stop button: 36px visual inside a 44px target. */
function RoundButton({ label, icon, disabled, onClick }: { label: string; icon: ReactNode; disabled?: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={onClick}
      className="group flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-default"
    >
      <span className="flex size-9 items-center justify-center rounded-full bg-text text-bg transition duration-150 group-active:scale-90 group-disabled:bg-surface-2 group-disabled:text-muted">
        {icon}
      </span>
    </button>
  )
}

export function Composer({
  ref,
  draftKey,
  model,
  modelName,
  historyKinds,
  streaming,
  online,
  disabled,
  keyboardOpen,
  webSearch,
  onWebSearchChange,
  effort,
  effortOptions,
  onEffortChange,
  onSend,
  onStop,
}: ComposerProps) {
  const [text, setText] = useState(() => getDraft(draftKey))
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [textFiles, setTextFiles] = useState<TextFileDraft[]>([])
  const [pending, setPending] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  /** draft the prompt menu was dismissed at; it reappears once the draft changes */
  const [promptsDismissedAt, setPromptsDismissedAt] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputs = {
    camera: useRef<HTMLInputElement>(null),
    photos: useRef<HTMLInputElement>(null),
    pdf: useRef<HTMLInputElement>(null),
    text: useRef<HTMLInputElement>(null),
  }
  const finePointer = useFinePointer()
  const imageModel = model?.kind === 'image'
  const options = attachOptions(model)

  const updateText = useCallback(
    (value: string) => {
      setText(value)
      setDraft(draftKey, value)
    },
    [draftKey],
  )

  useImperativeHandle(
    ref,
    () => ({
      setText(value) {
        updateText(value)
        textareaRef.current?.focus()
        requestAnimationFrame(() => moveCaretToEnd(textareaRef.current))
      },
      focus() {
        textareaRef.current?.focus()
      },
      hasFocus() {
        return !!textareaRef.current && document.activeElement === textareaRef.current
      },
    }),
    [updateText],
  )

  const showPrompts = text.startsWith('/') && promptsDismissedAt !== text && !menuOpen && !disabled
  const closePrompts = useCallback(() => setPromptsDismissedAt(text), [text])
  const pickPrompt = useCallback(
    (value: string) => {
      updateText(value)
      setPromptsDismissedAt(value)
      textareaRef.current?.focus()
      requestAnimationFrame(() => moveCaretToEnd(textareaRef.current))
    },
    [updateText],
  )

  // Tapping anywhere outside the composer dismisses the prompt menu.
  useEffect(() => {
    if (!showPrompts) return
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !boxRef.current?.contains(e.target)) closePrompts()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [showPrompts, closePrompts])

  useLayoutEffect(() => autoGrow(textareaRef.current, MAX_INPUT_PX), [text])

  const warm = () => warmProvider(model?.provider)

  const sendable = imageModel ? !!text.trim() : !!text.trim() || attachments.length > 0 || textFiles.length > 0
  const canSend = sendable && !!model && online && !disabled && !streaming && pending === 0

  const send = () => {
    if (!canSend) return
    onSend(imageModel ? text.trim() : composeMessageText(text, textFiles), imageModel ? [] : attachments)
    updateText('')
    setAttachments([])
    setTextFiles([])
    // Dismiss the iOS keyboard on send (keepFocus on the button deliberately preserves
    // focus otherwise, so blur explicitly here). Touch devices only: on desktop,
    // Enter-to-send keeps focus in the textarea.
    if (!finePointer) textareaRef.current?.blur()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && finePointer) {
      e.preventDefault()
      send()
    }
  }

  const addImages = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'))
    if (images.length < files.length) toast('Only images can be added here', { kind: 'error' })
    setPending((n) => n + images.length)
    for (const file of images) {
      try {
        const attachment = await prepareImage(file)
        setAttachments((list) => [...list, attachment])
      } catch {
        toast(`Couldn't add ${file.name || 'that image'}`, { kind: 'error' })
      } finally {
        setPending((n) => n - 1)
      }
    }
  }

  const addPdfs = (files: File[]) => {
    for (const file of files) {
      if (file.type && file.type !== 'application/pdf') {
        toast(`${file.name} isn't a PDF`, { kind: 'error' })
        continue
      }
      if (file.size > MAX_PDF_BYTES) {
        toast(`${file.name} is too large (max 25 MB)`, { kind: 'error' })
        continue
      }
      const attachment: Attachment = { id: newId(), kind: 'file', name: file.name, mimeType: 'application/pdf', size: file.size, blob: file }
      setAttachments((list) => [...list, attachment])
    }
  }

  const addTextFiles = async (files: File[]) => {
    for (const file of files) {
      if (file.size > MAX_TEXT_FILE_BYTES) {
        toast(`${file.name} is too large (max 512 KB)`, { kind: 'error' })
        continue
      }
      try {
        const content = await file.text()
        if (looksBinary(content)) {
          toast(`${file.name} doesn't look like a text file`, { kind: 'error' })
          continue
        }
        setTextFiles((list) => [...list, { id: newId(), name: file.name, text: content, size: file.size }])
      } catch {
        toast(`Couldn't read ${file.name}`, { kind: 'error' })
      }
    }
  }

  const onFiles = (source: AttachSource) => (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    if (source === 'camera' || source === 'photos') void addImages(files)
    else if (source === 'pdf') addPdfs(files)
    else void addTextFiles(files)
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!options.includes('photos')) return
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
    if (images.length === 0) return
    e.preventDefault()
    void addImages(images)
  }

  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const pick = (source: AttachSource) => {
    setMenuOpen(false)
    inputs[source].current?.click()
  }

  const warning = model
    ? compatibilityWarning(modelName, unreadableKinds(model, [...historyKinds.map((kind) => ({ kind })), ...attachments]))
    : null
  const hasTray = !imageModel && (attachments.length > 0 || textFiles.length > 0 || pending > 0)
  const searchable = !!model?.supportsWebSearch

  return (
    // pb-safe collapses to 0 while the keyboard is open, so the box sits right on top of it.
    // bg-bg paints the safe-area padding with the app background so it can never
    // show a dark backing layer beneath it on iOS (the reported black bar).
    <div className="shrink-0 bg-bg px-2.5 pt-1 pb-safe">
      {!online ? (
        <p className="flex items-center gap-1.5 px-2 pb-1.5 text-[13px] text-muted" role="status">
          <WifiOff className="size-3.5 shrink-0" aria-hidden />
          You're offline
        </p>
      ) : (
        warning && (
          <p className="flex items-center gap-1.5 px-2 pb-1.5 text-[13px] text-muted">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{warning}</span>
          </p>
        )
      )}
      <div ref={boxRef} className={cn('relative', keyboardOpen ? 'mb-1.5' : 'mb-2')}>
        {menuOpen && <AttachMenu options={options} onPick={pick} onClose={closeMenu} />}
        {showPrompts && (
          <div className="absolute inset-x-0 bottom-full z-40 mb-2">
            <PromptMenu query={text.slice(1)} onPick={pickPrompt} onClose={closePrompts} />
          </div>
        )}
        <div
          className="cursor-text rounded-[28px] border border-border bg-bg shadow-soft dark:border-transparent dark:bg-surface dark:shadow-none"
          onClick={(e) => {
            // taps on the box's empty areas focus the input, like a native text field
            if (e.target instanceof Element && !e.target.closest('button, textarea, input, a')) textareaRef.current?.focus()
          }}
        >
          {hasTray && (
            <AttachmentTray
              attachments={attachments}
              textFiles={textFiles}
              pending={pending}
              onRemoveAttachment={(id) => setAttachments((list) => list.filter((a) => a.id !== id))}
              onRemoveTextFile={(id) => setTextFiles((list) => list.filter((f) => f.id !== id))}
            />
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            disabled={disabled}
            aria-label="Message"
            placeholder={imageModel ? 'Describe an image…' : 'Ask anything'}
            enterKeyHint={finePointer ? 'send' : 'enter'}
            autoComplete="off"
            onFocus={warm}
            onChange={(e) => {
              // first keystroke of a draft: the send is coming, get the connection ready
              if (!text && e.target.value) warm()
              updateText(e.target.value)
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[16px] leading-6 text-text outline-none placeholder:text-muted disabled:opacity-60"
          />
          <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
            {options.length > 0 && (
              <IconButton
                label="Add attachment"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                disabled={disabled}
                icon={<Plus className={cn('size-[22px] transition-transform duration-200', menuOpen && 'rotate-45')} />}
                onClick={() => setMenuOpen((v) => !v)}
              />
            )}
            {searchable && (
              <span className="contents" onMouseDown={keepFocus}>
                <SearchToggle enabled={webSearch} onChange={onWebSearchChange} model={model} />
              </span>
            )}
            {!imageModel && <ThinkingPicker value={effort} options={effortOptions} onChange={onEffortChange} disabled={disabled} />}
            <span className="flex-1" aria-hidden />
            {streaming ? (
              <RoundButton label="Stop" icon={<Square className="size-3.5 fill-current" strokeWidth={0} />} onClick={onStop} />
            ) : (
              <RoundButton label="Send" disabled={!canSend} icon={<ArrowUp className="size-5" strokeWidth={2.5} />} onClick={send} />
            )}
          </div>
        </div>
      </div>
      <input ref={inputs.camera} type="file" accept="image/*" capture="environment" hidden onChange={onFiles('camera')} />
      <input ref={inputs.photos} type="file" accept="image/*" multiple hidden onChange={onFiles('photos')} />
      <input ref={inputs.pdf} type="file" accept="application/pdf,.pdf" multiple hidden onChange={onFiles('pdf')} />
      <input ref={inputs.text} type="file" accept={TEXT_FILE_ACCEPT} multiple hidden onChange={onFiles('text')} />
    </div>
  )
}
