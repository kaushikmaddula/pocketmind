import { useEffect, useRef, useState } from 'react'
import { Sheet, Switch, TextArea } from '@/components/ui'
import { formatCost, formatTokens } from '@/lib/format'
import type { ReasoningEffort } from '@/lib/types'
import type { ChatTotals } from '../messageUtils'
import { SegmentedControl } from './SegmentedControl'

export interface ChatPrefs {
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  memoryEnabled: boolean
}

interface ChatSettingsSheetProps {
  open: boolean
  onClose(): void
  prefs: ChatPrefs
  onChange(patch: Partial<ChatPrefs>): void
  supportsReasoning: boolean
  globalMemoryEnabled: boolean
  totals: ChatTotals
}

const EFFORTS: { value: ReasoningEffort; label: string }[] = [
  { value: 'default', label: 'Auto' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
]

/** Local text state, saved 400ms after typing stops and when the sheet unmounts. */
function SystemPromptField({ value, onCommit }: { value: string; onCommit(value: string): void }) {
  const [draft, setDraft] = useState(value)
  const committed = useRef(value)
  const latest = useRef({ draft, onCommit })
  latest.current = { draft, onCommit }

  useEffect(() => {
    if (draft === committed.current) return
    const t = setTimeout(() => {
      committed.current = draft
      latest.current.onCommit(draft)
    }, 400)
    return () => clearTimeout(t)
  }, [draft])

  useEffect(
    () => () => {
      if (latest.current.draft !== committed.current) latest.current.onCommit(latest.current.draft)
    },
    [],
  )

  return (
    <TextArea
      label="System prompt"
      placeholder="e.g. Be concise. Answer in British English."
      hint="Instructions the model follows for this chat."
      rows={4}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
    />
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col rounded-2xl bg-surface-2 px-4 py-3">
      <span className="text-[13px] text-muted">{label}</span>
      <span className="text-[17px] font-semibold tabular-nums">{value}</span>
    </div>
  )
}

export function ChatSettingsSheet({ open, onClose, prefs, onChange, supportsReasoning, globalMemoryEnabled, totals }: ChatSettingsSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} title="Chat settings">
      <div className="flex flex-col gap-5 px-4 pt-1 pb-5">
        <SystemPromptField value={prefs.systemPrompt ?? ''} onCommit={(v) => onChange({ systemPrompt: v.trim() ? v : undefined })} />

        {supportsReasoning && (
          <section className="flex flex-col gap-1.5">
            <span className="px-1 text-sm font-medium text-muted">Reasoning effort</span>
            <SegmentedControl
              label="Reasoning effort"
              value={prefs.reasoningEffort ?? 'default'}
              options={EFFORTS}
              onChange={(v) => onChange({ reasoningEffort: v })}
            />
          </section>
        )}

        <div className="flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[16px]">Use memory</span>
            <span className="text-[13px] leading-snug text-muted">
              {prefs.memoryEnabled ? 'Memories are used and learned in this chat.' : 'Incognito: memories aren’t used or saved here.'}
              {!globalMemoryEnabled && ' Memory is turned off in Settings.'}
            </span>
          </div>
          <Switch label="Use memory" checked={prefs.memoryEnabled} onChange={(v) => onChange({ memoryEnabled: v })} />
        </div>

        <section className="flex flex-col gap-1.5">
          <span className="px-1 text-sm font-medium text-muted">This chat</span>
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Tokens" value={formatTokens(totals.tokens) || '0'} />
            <Stat label="Cost" value={totals.hasCost ? formatCost(totals.costUsd) : '—'} />
          </div>
        </section>
      </div>
    </Sheet>
  )
}
