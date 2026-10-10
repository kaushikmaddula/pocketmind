import { useEffect, useState } from 'react'
import { Cloud, CloudCheck, CloudDownload, CloudOff, KeyRound, RefreshCw } from 'lucide-react'
import { Button, ListGroup, ListRow, Sheet, Spinner, Switch, toast } from '@/components/ui'
import {
  downloadPending,
  friendlySyncError,
  MONTHLY_WRITE_LIMIT,
  refreshStatus,
  syncNow,
  turnOff,
  turnOn,
  useSyncStatus,
  type RestoreResult,
  type SyncSummary,
} from '@/lib/sync'
import type { Settings } from '@/lib/types'
import { formatBytes, syncedAgo } from './format'
import { RecoveryCodeSheet } from './RecoveryCodeSheet'
import { progressText, RestoreFields, useRestore } from './RestoreForm'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

type SheetName = 'code' | 'off' | 'restore' | null

export function CloudBackupSection({ settings }: { settings: Settings }) {
  const cfg = settings.sync
  const on = !!cfg?.enabled
  const { busy, error, state } = useSyncStatus()
  const [sheet, setSheet] = useState<SheetName>(null)
  const [firstTime, setFirstTime] = useState(false)
  const [turningOn, setTurningOn] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const close = () => setSheet(null)

  useEffect(() => {
    if (cfg?.code) void refreshStatus(cfg.code)
  }, [cfg?.code])

  const enable = async () => {
    if (turningOn) return
    setTurningOn(true)
    try {
      const { reused } = await turnOn()
      if (reused) toast('Cloud backup is back on', { kind: 'success' })
      else {
        setFirstTime(true)
        setSheet('code')
      }
    } catch (e) {
      toast(friendlySyncError(e), { kind: 'error' })
    } finally {
      setTurningOn(false)
    }
  }

  const runNow = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const outcome = await syncNow()
      if (outcome === 'pushed') toast('Backed up', { kind: 'success' })
      else if (outcome === 'unchanged') toast('Already up to date', { kind: 'success' })
      else if (outcome === 'paused') toast('Paused until next month to stay within the free storage limit', { kind: 'error' })
      void downloadPending().catch(() => undefined)
    } catch (e) {
      toast(friendlySyncError(e), { kind: 'error' })
    } finally {
      setSyncing(false)
    }
  }

  return (
    <>
      <ListGroup
        title="Cloud backup"
        footer={
          on
            ? 'Encrypted on this device with your recovery code before upload, so only you can read it. Includes API keys; the app lock stays on this device.'
            : 'Keeps your chats safe if PocketMind is removed from this device. Encrypted with a code only you have.'
        }
      >
        {on && cfg ? (
          <>
            <StatusRow summary={state?.syncId ? state : undefined} busy={busy || syncing} error={error} />
            <ListRow
              icon={<RefreshCw className="size-5" />}
              label="Sync now"
              trailing={syncing ? <Spinner className="size-5 text-muted" /> : undefined}
              onClick={() => void runNow()}
            />
            <ListRow
              icon={<KeyRound className="size-5" />}
              label="Show recovery code"
              onClick={() => {
                setFirstTime(false)
                setSheet('code')
              }}
            />
            <ListRow icon={<CloudOff className="size-5" />} label="Turn off" danger onClick={() => setSheet('off')} />
          </>
        ) : (
          <>
            <ListRow
              icon={<Cloud className="size-5" />}
              label="Turn on cloud backup"
              description={cfg?.code ? 'Resumes your existing backup and recovery code' : 'Chats, memories, assistants and settings, backed up automatically'}
              trailing={turningOn ? <Spinner className="size-5 text-muted" /> : undefined}
              onClick={() => void enable()}
            />
            <ListRow
              icon={<CloudDownload className="size-5" />}
              label="Restore from cloud backup"
              description="Use the recovery code from another install"
              onClick={() => setSheet('restore')}
            />
          </>
        )}
      </ListGroup>

      {cfg && <RecoveryCodeSheet open={sheet === 'code'} code={cfg.code} firstTime={firstTime} onClose={close} />}
      <TurnOffSheet open={sheet === 'off'} onClose={close} />
      <RestoreSheet open={sheet === 'restore'} onClose={close} />
    </>
  )
}

function StatusRow({ summary, busy, error }: { summary?: SyncSummary; busy: boolean; error?: string }) {
  const syncedAt = summary && (summary.dirty ? summary.lastPushAt : Math.max(summary.lastPushAt ?? 0, summary.checkedAt ?? 0) || undefined)
  const details = [
    summary?.lastSize ? formatBytes(summary.lastSize) : undefined,
    summary ? `${summary.puts.toLocaleString()} of ${MONTHLY_WRITE_LIMIT.toLocaleString()} writes this month` : undefined,
    summary?.pendingDownloads ? `${plural(summary.pendingDownloads, 'attachment')} still downloading` : undefined,
  ].filter(Boolean)
  return (
    <ListRow
      icon={<CloudCheck className="size-5" />}
      label={busy ? 'Syncing…' : 'Last synced'}
      detail={busy ? undefined : syncedAt ? syncedAgo(syncedAt) : 'Not yet'}
      trailing={busy ? <Spinner className="size-5 text-muted" /> : undefined}
      description={
        <>
          {details.join(' · ')}
          {error && (
            <>
              {details.length > 0 && <br />}
              <span className="text-danger">{error}</span>
            </>
          )}
        </>
      }
    />
  )
}

function TurnOffSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const [deleteCloud, setDeleteCloud] = useState(false)
  const [busy, setBusy] = useState(false)

  const confirm = async () => {
    setBusy(true)
    try {
      await turnOff({ deleteCloud })
      toast(deleteCloud ? 'Cloud backup turned off and deleted' : 'Cloud backup turned off', { kind: 'success' })
      onClose()
    } catch (e) {
      toast(friendlySyncError(e), { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Turn off cloud backup?">
      <div className="flex flex-col gap-4 px-4 pt-0.5 pb-3">
        <p className="px-1 text-[15px] leading-relaxed text-muted">
          {deleteCloud
            ? 'This device stops backing up and the encrypted copy is deleted from the cloud. Nothing on this device is removed.'
            : 'This device stops backing up. The cloud copy stays, and turning it on again resumes with the same recovery code.'}
        </p>
        <div className="overflow-hidden rounded-2xl bg-surface-2">
          <ListRow label="Delete cloud copy" trailing={<Switch label="Delete cloud copy" checked={deleteCloud} onChange={setDeleteCloud} />} />
        </div>
        <div className="flex flex-col gap-2">
          <Button variant="destructive" block loading={busy} onClick={() => void confirm()}>
            {deleteCloud ? 'Turn off and delete' : 'Turn off'}
          </Button>
          <Button variant="secondary" block disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Sheet>
  )
}

function RestoreSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const restore = useRestore('fill', (r: RestoreResult) => {
    toast(
      r.failedAttachments
        ? `Restored ${plural(r.conversations, 'chat')}. ${plural(r.failedAttachments, 'attachment')} will download later.`
        : `Restored ${plural(r.conversations, 'chat')} and ${plural(r.memories, 'memory', 'memories')}`,
      { kind: 'success' },
    )
    onClose()
  })

  return (
    <Sheet
      open={open}
      onClose={() => !restore.busy && onClose()}
      title="Restore from cloud backup"
      footer={
        <Button block type="submit" form="settings-restore" loading={restore.busy}>
          {restore.busy ? progressText(restore.progress) : 'Restore'}
        </Button>
      }
    >
      <div className="flex flex-col gap-3 px-4 pb-3">
        <p className="px-1 text-[15px] leading-snug text-muted">
          Chats and memories from the backup are added to this device. After restoring, this device keeps backing up with that code.
        </p>
        <RestoreFields restore={restore} formId="settings-restore" />
      </div>
    </Sheet>
  )
}
