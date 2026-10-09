import { useCallback, useEffect, useId, useState } from 'react'
import { Trash } from 'lucide-react'
import { Button, Sheet, TextArea, TextField, toast } from '@/components/ui'
import { createPrompt, deletePrompt, updatePrompt, type PromptDraft } from '@/lib/assistants'
import type { SavedPrompt } from '@/lib/types'
import { ConfirmSheet } from '@/features/history/ConfirmSheet'

const TITLE_MAX = 60
const NEW_SESSION = {}

export interface PromptEditorSheetProps {
  open: boolean
  /** undefined = new prompt */
  prompt?: SavedPrompt
  /** must be stable */
  onClose(): void
}

export function PromptEditorSheet({ open, prompt, onClose }: PromptEditorSheetProps) {
  const [draft, setDraft] = useState<PromptDraft>({ title: '', text: '' })
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const formId = useId()
  const titleId = useId()

  // Reset during render so reopening never flashes the previous values.
  const session = open ? (prompt ?? NEW_SESSION) : null
  const [shownSession, setShownSession] = useState<object | null>(null)
  if (shownSession !== session) {
    setShownSession(session)
    if (open) {
      setDraft({ title: prompt?.title ?? '', text: prompt?.text ?? '' })
      setConfirmOpen(false)
    }
  }

  useEffect(() => {
    if (!open || prompt) return
    // after the sheet has taken focus
    const t = setTimeout(() => document.getElementById(titleId)?.focus(), 80)
    return () => clearTimeout(t)
  }, [open, prompt, titleId])

  const closeConfirm = useCallback(() => setConfirmOpen(false), [])

  const changed = !prompt || draft.title.trim() !== prompt.title || draft.text !== prompt.text
  const canSave = !!draft.text.trim() && changed && !busy

  const save = async () => {
    if (!canSave) return
    setBusy(true)
    try {
      if (prompt) await updatePrompt(prompt.id, draft)
      else await createPrompt(draft)
      toast(prompt ? 'Prompt saved' : 'Prompt added', { kind: 'success' })
      onClose()
    } catch {
      toast('Couldn’t save this prompt', { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!prompt) return
    await deletePrompt(prompt.id)
    setConfirmOpen(false)
    onClose()
    toast('Prompt deleted')
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={prompt ? 'Edit prompt' : 'New prompt'}
        footer={
          <div className="flex gap-2">
            {prompt && (
              <Button variant="danger" icon={<Trash className="size-4" />} onClick={() => setConfirmOpen(true)}>
                Delete
              </Button>
            )}
            <Button type="submit" form={formId} className="flex-1" disabled={!canSave} loading={busy}>
              Save
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-4 px-4 pt-1 pb-4"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <TextField
            id={titleId}
            label="Title"
            value={draft.title}
            maxLength={TITLE_MAX}
            placeholder="e.g. Fix my grammar"
            hint="Type / and part of the title in a chat to find it."
            autoComplete="off"
            enterKeyHint="next"
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
          />
          <TextArea
            label="Prompt"
            rows={8}
            value={draft.text}
            placeholder="e.g. Fix the grammar and spelling in the text below. Keep my tone:"
            hint="Picking it replaces what's in the message box with this text."
            onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
          />
        </form>
      </Sheet>
      <ConfirmSheet
        open={confirmOpen}
        onClose={closeConfirm}
        title={`Delete “${prompt?.title ?? ''}”?`}
        message="You can't undo this."
        confirmLabel="Delete prompt"
        onConfirm={remove}
      />
    </>
  )
}
