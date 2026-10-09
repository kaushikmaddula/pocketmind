import { useEffect, useId, useState } from 'react'
import { Trash } from 'lucide-react'
import { Button, Sheet, TextArea, toast } from '@/components/ui'
import { deleteMemory, MAX_MEMORY_CHARS, normalizeMemoryText, restoreMemory, saveMemory, updateMemory } from '@/lib/memory'
import type { Memory } from '@/lib/types'

export interface MemorySheetProps {
  open: boolean
  /** undefined = add a new memory */
  memory?: Memory
  /** must be stable */
  onClose(): void
}

/** Add or edit one memory. */
export function MemorySheet({ open, memory, onClose }: MemorySheetProps) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const fieldId = useId()

  useEffect(() => {
    if (!open) return
    setText(memory?.text ?? '')
    // after the sheet has taken focus
    const t = setTimeout(() => document.getElementById(fieldId)?.focus(), 80)
    return () => clearTimeout(t)
  }, [open, memory, fieldId])

  const clean = normalizeMemoryText(text)
  const canSave = !!clean && clean !== memory?.text && !busy

  const save = async () => {
    if (!canSave) return
    setBusy(true)
    try {
      if (memory) {
        await updateMemory(memory.id, clean)
        toast('Memory updated', { kind: 'success' })
      } else {
        const { created } = await saveMemory(clean, 'manual')
        toast(created ? 'Memory added' : 'Already remembered', { kind: created ? 'success' : 'info' })
      }
      onClose()
    } catch {
      toast("Couldn't save this memory", { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!memory) return
    await deleteMemory(memory.id)
    onClose()
    toast('Memory deleted', { action: { label: 'Undo', onClick: () => void restoreMemory(memory) } })
  }

  const nearLimit = text.length > MAX_MEMORY_CHARS - 60

  return (
    <Sheet open={open} onClose={onClose} title={memory ? 'Edit memory' : 'Add memory'}>
      <form
        className="flex flex-col gap-4 px-4 pt-1 pb-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <TextArea
          id={fieldId}
          aria-label="Memory"
          rows={4}
          value={text}
          maxLength={MAX_MEMORY_CHARS}
          enterKeyHint="done"
          placeholder="e.g. I'm vegetarian and allergic to peanuts"
          hint={nearLimit ? `${text.length}/${MAX_MEMORY_CHARS}` : 'Short facts work best, one idea per memory.'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void save()
            }
          }}
        />
        <div className="flex gap-2">
          {memory && (
            <Button variant="danger" icon={<Trash className="size-4" />} onClick={() => void remove()}>
              Delete
            </Button>
          )}
          <Button type="submit" className="flex-1" disabled={!canSave} loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Sheet>
  )
}
