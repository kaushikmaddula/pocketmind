import { useCallback, useRef, useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useLocation } from 'wouter'
import { Download, RotateCcw, Trash2, Upload, X } from 'lucide-react'
import { Button, ListGroup, ListRow, Sheet, Spinner, Switch, toast } from '@/components/ui'
import { BackupError, backupFileName, exportBackup, importBackup } from '@/lib/backup'
import { db } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { stopAllRuns } from '@/features/chat/chatController'
import { syncCatalog } from './catalogSync'
import { ConfirmSheet } from './ConfirmSheet'
import { saveFile } from './saveFile'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Set once a backup has been exported (or imported); hides the backup nudge for good. */
const EXPORTED_FLAG = 'pocketmind.backupExportedAt'
/** Set when the user dismisses the nudge; the nudge stays hidden until an export happens. */
const NUDGE_DISMISSED_FLAG = 'pocketmind.backupNudgeDismissed'

export function DataSection() {
  const [, navigate] = useLocation()
  const chatCount = useLiveQuery(() => db.conversations.count(), [])
  const [sheet, setSheet] = useState<'export' | 'deleteChats' | 'reset' | null>(null)
  const [importing, setImporting] = useState(false)
  // --- Backup nudge (lane 5): one subtle line, only until the first backup ---
  const [showNudge, setShowNudge] = useState(
    () => !localStorage.getItem(EXPORTED_FLAG) && !localStorage.getItem(NUDGE_DISMISSED_FLAG),
  )
  const dismissNudge = useCallback(() => {
    localStorage.setItem(NUDGE_DISMISSED_FLAG, '1')
    setShowNudge(false)
  }, [])
  const fileInput = useRef<HTMLInputElement>(null)
  const close = useCallback(() => {
    setSheet(null)
    // Exporting from the sheet below hides the nudge for good.
    if (localStorage.getItem(EXPORTED_FLAG)) setShowNudge(false)
  }, [])

  const onImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImporting(true)
    try {
      const before = JSON.stringify((await getSettings()).keys)
      const r = await importBackup(file)
      const parts = [plural(r.conversations, 'chat'), plural(r.messages, 'message'), plural(r.memories, 'memory', 'memories')]
      if (r.assistants) parts.push(plural(r.assistants, 'assistant'))
      if (r.prompts) parts.push(plural(r.prompts, 'prompt'))
      toast(`Imported ${parts.join(', ')}`, { kind: 'success' })
      // Importing means a backup exists somewhere: hide the nudge for good too.
      localStorage.setItem(EXPORTED_FLAG, new Date().toISOString())
      setShowNudge(false)
      if (JSON.stringify((await getSettings()).keys) !== before) void syncCatalog()
    } catch (err) {
      toast(err instanceof BackupError ? err.message : 'Couldn’t import this backup.', { kind: 'error' })
    } finally {
      setImporting(false)
    }
  }

  const deleteChats = async () => {
    // In-flight replies would otherwise keep streaming (and billing) after their chats are gone.
    stopAllRuns()
    await db.transaction('rw', db.conversations, db.messages, async () => {
      await db.messages.clear()
      await db.conversations.clear()
    })
    toast('All chats deleted', { kind: 'success' })
  }

  const resetApp = async () => {
    stopAllRuns()
    await db.transaction('rw', db.tables, async () => {
      await Promise.all(db.tables.map((t) => t.clear()))
    })
    navigate('/welcome', { replace: true })
  }

  return (
    <>
      {showNudge && (
        <div className="flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3">
          <p className="flex-1 text-[14px] leading-snug text-muted">Your data lives only on this device. Export a backup.</p>
          <button type="button" aria-label="Dismiss backup reminder" onClick={dismissNudge} className="shrink-0 text-muted">
            <X className="size-4" />
          </button>
        </div>
      )}
      <ListGroup title="Data" footer="Backups include chats, attachments, memories, assistants, prompts and settings. The app lock stays on this device.">
        <ListRow icon={<Download className="size-5" />} label="Export backup" onClick={() => setSheet('export')} />
        <ListRow
          icon={<Upload className="size-5" />}
          label="Import backup"
          description="Merges with what’s already here"
          trailing={importing ? <Spinner className="size-5 text-muted" /> : undefined}
          onClick={() => !importing && fileInput.current?.click()}
        />
        <ListRow
          icon={<Trash2 className="size-5" />}
          label="Delete all chats"
          detail={chatCount ? String(chatCount) : undefined}
          danger
          onClick={() => setSheet('deleteChats')}
        />
        <ListRow icon={<RotateCcw className="size-5" />} label="Reset app" danger onClick={() => setSheet('reset')} />
      </ListGroup>
      <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" onChange={onImportFile} />

      <ExportSheet open={sheet === 'export'} onClose={close} />
      <ConfirmSheet
        open={sheet === 'deleteChats'}
        onClose={close}
        title="Delete all chats?"
        message={`This permanently deletes ${plural(chatCount ?? 0, 'chat')} and their messages from this device. Memories and settings are kept.`}
        confirmLabel="Delete all chats"
        onConfirm={deleteChats}
      />
      <ConfirmSheet
        open={sheet === 'reset'}
        onClose={close}
        title="Reset PocketMind?"
        message="This deletes every chat, memory, setting and API key from this device. Export a backup first if you want to keep anything."
        confirmLabel="Reset app"
        onConfirm={resetApp}
      />
    </>
  )
}

function ExportSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const [includeKeys, setIncludeKeys] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async () => {
    setBusy(true)
    try {
      const blob = await exportBackup({ includeKeys })
      const result = await saveFile(blob, backupFileName())
      if (result === 'saved') {
        localStorage.setItem(EXPORTED_FLAG, new Date().toISOString())
        toast('Backup exported', { kind: 'success' })
        onClose()
      }
    } catch {
      toast('Couldn’t export a backup.', { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Export backup"
      footer={
        <Button block loading={busy} icon={<Download className="size-5" />} onClick={run}>
          Export
        </Button>
      }
    >
      <div className="flex flex-col gap-3 px-4 pb-3">
        <p className="px-1 text-[15px] leading-snug text-muted">Saves your chats, attachments, memories, assistants, prompts and settings to a JSON file.</p>
        <div className="overflow-hidden rounded-2xl bg-surface-2">
          <ListRow label="Include API keys" trailing={<Switch label="Include API keys" checked={includeKeys} onChange={setIncludeKeys} />} />
        </div>
        {includeKeys && (
          <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-[14px] leading-snug text-danger">
            Anyone with this file can use your keys and spend your credits. Keep it somewhere private.
          </p>
        )}
      </div>
    </Sheet>
  )
}
