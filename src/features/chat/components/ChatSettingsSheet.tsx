import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ClipboardCopy, Share } from 'lucide-react'
import { Sheet, Spinner, Switch, TextArea, toast } from '@/components/ui'
import { conversationToMarkdown, shareConversation } from '@/lib/exportChat'
import type { ContextMeter } from '@/lib/engine'
import { formatCost, formatTokens } from '@/lib/format'
import type { ReasoningEffort } from '@/lib/types'
import type { ChatTotals } from '../messageUtils'
import { SegmentedControl } from './SegmentedControl'

export interface ChatPrefs {
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  memoryEnabled: boolean
  webSearch?: boolean
}

interface ChatSettingsSheetProps {
  open: boolean
  onClose(): void
  prefs: ChatPrefs
  onChange(patch: Partial<ChatPrefs>): void
  supportsReasoning: boolean
  /** levels the model accepts, led by 'default' */
  efforts: ReasoningEffort[]
  globalMemoryEnabled: boolean
  totals: ChatTotals
  /** what the next request would carry; omitted for an empty chat */
  context?: ContextMeter
  /** saved chat to share; omitted on the new-chat screen */
  conversationId?: string
}

const EFFORT_LABELS: Record<ReasoningEffort, string> = { default: 'Auto', low: 'Low', medium: 'Medium', high: 'High' }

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

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col rounded-2xl bg-surface-2 px-4 py-3">
      <span className="text-[13px] text-muted">{label}</span>
      <span className="text-[17px] font-semibold tabular-nums">{value}</span>
      {hint && <span className="text-[12px] text-muted tabular-nums">{hint}</span>}
    </div>
  )
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** "Context ≈ 12k / 64k tokens · 8 earlier messages summarized" */
export function contextLabel({ tokens, window, summarized, dropped }: ContextMeter): string {
  const parts = [`Context ≈ ${formatTokens(tokens)} / ${formatTokens(window)} tokens`]
  if (summarized > 0) parts.push(`${plural(summarized, 'earlier message')} summarized`)
  if (dropped > 0) parts.push(`${plural(dropped, 'earlier message')} not sent`)
  return parts.join(' · ')
}

function ContextRow({ meter }: { meter: ContextMeter }) {
  const fill = Math.min(100, Math.round((meter.tokens / Math.max(1, meter.window)) * 100))
  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-surface-2 px-4 py-3">
      <span className="text-[13px] leading-snug text-muted tabular-nums">{contextLabel(meter)}</span>
      <div className="h-1 overflow-hidden rounded-full bg-border" aria-hidden>
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, fill)}%` }} />
      </div>
    </div>
  )
}

function ActionRow({ icon, label, busy, onClick }: { icon: ReactNode; label: string; busy: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left text-[16px] transition active:bg-border/40 disabled:opacity-60"
    >
      <span className="flex size-8 shrink-0 items-center justify-center text-accent">{busy ? <Spinner className="size-4" /> : icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  )
}

/** Safari only allows clipboard writes inside the tap, so hand it a pending blob instead of awaiting first. */
async function copyMarkdown(conversationId: string): Promise<void> {
  const markdown = conversationToMarkdown(conversationId)
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    const blob = markdown.then((md) => new Blob([md], { type: 'text/plain' }))
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    return
  }
  await navigator.clipboard.writeText(await markdown)
}

function ShareActions({ conversationId, onDone }: { conversationId: string; onDone(): void }) {
  const [busy, setBusy] = useState<'share' | 'copy' | null>(null)

  const share = () => {
    setBusy('share')
    shareConversation(conversationId)
      .then((shared) => shared && onDone())
      .catch(() => toast("Couldn't share this chat", { kind: 'error' }))
      .finally(() => setBusy(null))
  }

  const copy = () => {
    setBusy('copy')
    copyMarkdown(conversationId)
      .then(() => toast('Chat copied as Markdown', { kind: 'success' }))
      .catch(() => toast("Couldn't copy this chat", { kind: 'error' }))
      .finally(() => setBusy(null))
  }

  return (
    <div className="divide-y divide-border overflow-hidden rounded-2xl bg-surface-2">
      <ActionRow icon={<Share className="size-5" />} label="Share chat" busy={busy === 'share'} onClick={share} />
      <ActionRow icon={<ClipboardCopy className="size-5" />} label="Copy as Markdown" busy={busy === 'copy'} onClick={copy} />
    </div>
  )
}

export function ChatSettingsSheet({
  open,
  onClose,
  prefs,
  onChange,
  supportsReasoning,
  efforts,
  globalMemoryEnabled,
  totals,
  context,
  conversationId,
}: ChatSettingsSheetProps) {
  const effortValue = prefs.reasoningEffort && efforts.includes(prefs.reasoningEffort) ? prefs.reasoningEffort : 'default'
  return (
    <Sheet open={open} onClose={onClose} title="Chat settings">
      <div className="flex flex-col gap-5 px-4 pt-1 pb-5">
        <SystemPromptField value={prefs.systemPrompt ?? ''} onCommit={(v) => onChange({ systemPrompt: v.trim() ? v : undefined })} />

        {supportsReasoning && (
          <section className="flex flex-col gap-1.5">
            <span className="px-1 text-sm font-medium text-muted">Reasoning effort</span>
            <SegmentedControl
              label="Reasoning effort"
              value={effortValue}
              options={efforts.map((value) => ({ value, label: EFFORT_LABELS[value] }))}
              onChange={(v) => onChange({ reasoningEffort: v })}
            />
            {effortValue === 'default' && (
              <span className="px-1 text-[13px] leading-snug text-muted">Thinks briefly on quick questions and more on hard ones.</span>
            )}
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
            <Stat
              label="Tokens"
              value={formatTokens(totals.tokens) || '0'}
              hint={totals.cachedTokens > 0 ? `${formatTokens(totals.cachedTokens)} read from cache` : undefined}
            />
            <Stat label="Cost" value={totals.hasCost ? formatCost(totals.costUsd) : '—'} />
          </div>
          {context && <ContextRow meter={context} />}
          {conversationId && <ShareActions conversationId={conversationId} onDone={onClose} />}
        </section>
      </div>
    </Sheet>
  )
}
