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
  type Ref,
} from 'react'
import { ArrowUp, Plus, Square, TriangleAlert, WifiOff } from 'lucide-react'
import type { Attachment, ModelInfo } from '@/lib/types'
import { cn } from '@/lib/cn'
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
import { AttachmentTray } from './AttachmentTray'

/** ~6 lines of 24px text + vertical padding */
const MAX_INPUT_PX = 6 * 24 + 20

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
  onSend(text: string, attachments: Attachment[]): void
  onStop(): void
}

/** Keeps focus (and the iOS keyboard) on the textarea when tapping send/stop. */
const keepFocus = (e: MouseEvent) => e.preventDefault()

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

  const sendable = imageModel ? !!text.trim() : !!text.trim() || attachments.length > 0 || textFiles.length > 0
  const canSend = sendable && !!model && online && !disabled && !streaming && pending === 0

  const send = () => {
    if (!canSend) return
    onSend(imageModel ? text.trim() : composeMessageText(text, textFiles), imageModel ? [] : attachments)
    updateText('')
    setAttachments([])
    setTextFiles([])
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
    <div className={cn('shrink-0 px-3 pt-1', !keyboardOpen && 'pb-safe')}>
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
      <div ref={boxRef} className="relative mb-2">
        {menuOpen && <AttachMenu options={options} onPick={pick} onClose={closeMenu} />}
        {showPrompts && (
          <div className="absolute inset-x-0 bottom-full z-40 mb-2">
            <PromptMenu query={text.slice(1)} onPick={pickPrompt} onClose={closePrompts} />
          </div>
        )}
        <div className="rounded-[26px] border border-border bg-surface transition-colors focus-within:border-accent/50">
          {hasTray && (
            <AttachmentTray
              attachments={attachments}
              textFiles={textFiles}
              pending={pending}
              onRemoveAttachment={(id) => setAttachments((list) => list.filter((a) => a.id !== id))}
              onRemoveTextFile={(id) => setTextFiles((list) => list.filter((f) => f.id !== id))}
            />
          )}
          <div className="flex items-end gap-1 p-1">
            {options.length > 0 && (
              <IconButton
                label="Add attachment"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                disabled={disabled}
                icon={<Plus className={cn('size-5 transition-transform duration-200', menuOpen && 'rotate-45')} />}
                onClick={() => setMenuOpen((v) => !v)}
              />
            )}
            {searchable && (
              <span className="contents" onMouseDown={keepFocus}>
                <SearchToggle enabled={webSearch} onChange={onWebSearchChange} model={model} />
              </span>
            )}
            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              disabled={disabled}
              aria-label="Message"
              placeholder={imageModel ? 'Describe an image…' : 'Message'}
              enterKeyHint={finePointer ? 'send' : 'enter'}
              autoComplete="off"
              onChange={(e) => updateText(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              className={cn(
                'min-h-11 min-w-0 flex-1 resize-none bg-transparent py-2.5 text-[16px] leading-6 text-text outline-none placeholder:text-muted disabled:opacity-60',
                options.length > 0 || searchable ? 'px-1' : 'px-3',
              )}
            />
            {streaming ? (
              <IconButton label="Stop" variant="filled" icon={<Square className="size-4 fill-current" />} onMouseDown={keepFocus} onClick={onStop} />
            ) : (
              <IconButton
                label="Send"
                variant="accent"
                disabled={!canSend}
                icon={<ArrowUp className="size-5" strokeWidth={2.5} />}
                onMouseDown={keepFocus}
                onClick={send}
              />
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
