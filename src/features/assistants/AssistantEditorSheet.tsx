import { useCallback, useEffect, useId, useState } from 'react'
import { Copy, Lock, Trash } from 'lucide-react'
import { Button, Sheet, TextArea, TextField, toast } from '@/components/ui'
import {
  createAssistant,
  deleteAssistant,
  duplicateAssistant,
  isDraftChanged,
  pickEmoji,
  toDraft,
  updateAssistant,
  type AssistantDraft,
} from '@/lib/assistants'
import { useModel } from '@/lib/catalog'
import { cn } from '@/lib/cn'
import { useSettings } from '@/lib/settings'
import { PROVIDERS, type Assistant, type ModelInfo } from '@/lib/types'
import { ConfirmSheet } from '@/features/history/ConfirmSheet'
import { ModelPickerSheet } from '@/features/models/ModelPickerSheet'
import { AssistantAvatar } from './AssistantList'
import { modelLabel } from './format'
import { InfoRow, OptionRow, Section, ToggleRow } from './SheetRows'

export const QUICK_EMOJIS = ['🤖', '🧑‍💻', '✍️', '🎓', '💡', '🗂️', '🌐', '🧠', '📚', '🎨', '🍳', '💪', '💼', '🧘', '✈️', '🎵']

const NAME_MAX = 40
const NEW_SESSION = {}

export interface AssistantEditorSheetProps {
  open: boolean
  /** undefined = new assistant; built-ins open read-only */
  assistant?: Assistant
  /** must be stable */
  onClose(): void
  /** shows another assistant in this sheet (after "Duplicate & edit") */
  onOpen(assistant: Assistant): void
}

export function AssistantEditorSheet({ open, assistant, onClose, onOpen }: AssistantEditorSheetProps) {
  const [draft, setDraft] = useState<AssistantDraft>(() => toDraft(assistant))
  const [busy, setBusy] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const formId = useId()
  const nameId = useId()

  // Reset during render (not in an effect) so switching to a fresh copy never flashes the old values.
  const session = open ? (assistant ?? NEW_SESSION) : null
  const [shownSession, setShownSession] = useState<object | null>(null)
  if (shownSession !== session) {
    setShownSession(session)
    if (open) {
      setDraft(toDraft(assistant))
      setPickerOpen(false)
      setConfirmOpen(false)
    }
  }

  useEffect(() => {
    if (!open || assistant) return
    // after the sheet has taken focus
    const t = setTimeout(() => document.getElementById(nameId)?.focus(), 80)
    return () => clearTimeout(t)
  }, [open, assistant, nameId])

  const closePicker = useCallback(() => setPickerOpen(false), [])
  const closeConfirm = useCallback(() => setConfirmOpen(false), [])
  const set = (patch: Partial<AssistantDraft>) => setDraft((d) => ({ ...d, ...patch }))

  const builtIn = !!assistant?.builtIn
  const canSave = !builtIn && !busy && !!draft.name.trim() && (!assistant || isDraftChanged(assistant, draft))

  const save = async () => {
    if (!canSave) return
    setBusy(true)
    try {
      if (assistant) await updateAssistant(assistant.id, draft)
      else await createAssistant(draft)
      toast(assistant ? 'Assistant saved' : 'Assistant created', { kind: 'success' })
      onClose()
    } catch {
      toast('Couldn’t save this assistant', { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const duplicate = async () => {
    if (!assistant) return
    setBusy(true)
    try {
      const copy = await duplicateAssistant(assistant.id)
      onOpen(copy)
      toast(`Created “${copy.name}”`, { kind: 'success' })
    } catch {
      toast('Couldn’t duplicate this assistant', { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!assistant) return
    try {
      await deleteAssistant(assistant.id)
      setConfirmOpen(false)
      onClose()
      toast('Assistant deleted')
    } catch {
      toast('Couldn’t delete this assistant', { kind: 'error' })
    }
  }

  const selectModel = (m: ModelInfo) => {
    if (m.kind !== 'chat') {
      toast('Pick a chat model for an assistant.', { kind: 'error' })
      return
    }
    set({ modelKey: m.key })
  }

  const footer = builtIn ? (
    <Button block icon={<Copy className="size-4" />} loading={busy} onClick={() => void duplicate()}>
      Duplicate & edit
    </Button>
  ) : (
    <div className="flex gap-2">
      {assistant && (
        <Button variant="danger" icon={<Trash className="size-4" />} onClick={() => setConfirmOpen(true)}>
          Delete
        </Button>
      )}
      <Button type="submit" form={formId} className="flex-1" disabled={!canSave} loading={busy}>
        Save
      </Button>
    </div>
  )

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="full"
        title={builtIn ? 'Built-in assistant' : assistant ? 'Edit assistant' : 'New assistant'}
        footer={footer}
      >
        {assistant?.builtIn ? (
          <BuiltInDetails assistant={assistant} />
        ) : (
          <form
            id={formId}
            className="flex flex-col gap-5 px-4 pt-1 pb-4"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <div className="flex flex-col gap-3">
              <div className="flex items-end gap-3">
                <div className="w-[4.5rem] shrink-0">
                  <TextField
                    label="Emoji"
                    value={draft.emoji}
                    onChange={(e) => set({ emoji: pickEmoji(e.target.value, draft.emoji) })}
                    style={{ textAlign: 'center', fontSize: 24 }}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="next"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <TextField
                    id={nameId}
                    label="Name"
                    value={draft.name}
                    maxLength={NAME_MAX}
                    placeholder="e.g. Travel planner"
                    autoComplete="off"
                    enterKeyHint="done"
                    onChange={(e) => set({ name: e.target.value })}
                  />
                </div>
              </div>
              <EmojiQuickPick value={draft.emoji} onPick={(emoji) => set({ emoji })} />
            </div>

            <TextArea
              label="Instructions"
              rows={10}
              value={draft.instructions}
              placeholder="How should this assistant behave? e.g. “You are a friendly travel planner. Ask about budget and dates first, then suggest a day-by-day plan.”"
              hint="Used as the system prompt for chats with this assistant."
              onChange={(e) => set({ instructions: e.target.value })}
            />

            <ModelSection modelKey={draft.modelKey} onUseDefault={() => set({ modelKey: undefined })} onChoose={() => setPickerOpen(true)} />

            <BehaviorSection draft={draft} onChange={set} />
          </form>
        )}
      </Sheet>

      <ModelPickerSheet open={pickerOpen} onClose={closePicker} title="Assistant model" selectedKey={draft.modelKey} onSelect={selectModel} />
      <ConfirmSheet
        open={confirmOpen}
        onClose={closeConfirm}
        title={`Delete “${assistant?.name ?? ''}”?`}
        message="Chats you already started with this assistant stay in your history."
        confirmLabel="Delete assistant"
        onConfirm={remove}
      />
    </>
  )
}

function EmojiQuickPick({ value, onPick }: { value: string; onPick(emoji: string): void }) {
  return (
    <div role="group" aria-label="Quick emoji" className="grid grid-cols-8 gap-1">
      {QUICK_EMOJIS.map((e) => {
        const selected = e === value
        return (
          <button
            key={e}
            type="button"
            aria-label={`Use ${e}`}
            aria-pressed={selected}
            onClick={() => onPick(e)}
            className={cn(
              'flex h-11 items-center justify-center rounded-xl text-[22px] leading-none transition active:scale-95',
              selected ? 'bg-accent/15 ring-2 ring-accent' : 'hover:bg-surface-2',
            )}
          >
            {e}
          </button>
        )
      })}
    </div>
  )
}

function ModelSection({ modelKey, onUseDefault, onChoose }: { modelKey?: string; onUseDefault(): void; onChoose(): void }) {
  const settings = useSettings()
  const defaultModel = useModel(settings?.defaultModelKey)
  const model = useModel(modelKey)
  return (
    <Section title="Model" footer={modelKey ? 'If this model isn’t available, your default model is used.' : undefined}>
      <OptionRow label="Use default model" description={defaultModel?.name} selected={!modelKey} onClick={onUseDefault} />
      <OptionRow
        label={modelKey ? modelLabel(model, modelKey) : 'Choose a model…'}
        description={modelKey ? (model ? PROVIDERS[model.provider].name : 'Not in your model list') : 'Always start with a specific model'}
        selected={!!modelKey}
        chevron
        onClick={onChoose}
      />
    </Section>
  )
}

function BehaviorSection({ draft, onChange }: { draft: AssistantDraft; onChange(patch: Partial<AssistantDraft>): void }) {
  const settings = useSettings()
  const globalMemoryOff = settings?.memoryEnabled === false
  return (
    <Section title="Behavior">
      <ToggleRow
        label="Memory"
        description={`Use and learn what PocketMind knows about you${globalMemoryOff ? ' (memory is off in Settings)' : ''}`}
        checked={draft.memoryEnabled}
        onChange={(v) => onChange({ memoryEnabled: v })}
      />
      <ToggleRow
        label="Web search"
        description="Search the web when the model supports it"
        checked={!!draft.webSearch}
        onChange={(v) => onChange({ webSearch: v })}
      />
    </Section>
  )
}

function BuiltInDetails({ assistant }: { assistant: Assistant }) {
  const onOff = (v: boolean | undefined) => (v ? 'On' : 'Off')
  return (
    <div className="flex flex-col gap-5 px-4 pt-1 pb-4">
      <div className="flex items-center gap-4">
        <AssistantAvatar emoji={assistant.emoji} size="lg" />
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate text-[20px] font-semibold">{assistant.name}</h2>
          <p className="flex items-center gap-1 text-[13px] text-muted">
            <Lock className="size-3" aria-hidden /> Read-only · duplicate it to customize
          </p>
        </div>
      </div>
      <Section title="Instructions">
        <p className="px-4 py-3 text-[15px] leading-relaxed break-words whitespace-pre-wrap select-text">{assistant.instructions}</p>
      </Section>
      <Section title="Behavior">
        <InfoRow label="Model" value="Default model" />
        <InfoRow label="Memory" value={onOff(assistant.memoryEnabled)} />
        <InfoRow label="Web search" value={onOff(assistant.webSearch)} />
      </Section>
    </div>
  )
}
