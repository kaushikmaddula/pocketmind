import type { ReactNode } from 'react'
import { FileCode, FileText, X } from 'lucide-react'
import type { Attachment } from '@/lib/types'
import { Spinner } from '@/components/ui'
import { formatBytes, type TextFileDraft } from '../attachments'
import { useObjectUrls } from '../hooks/useObjectUrls'

function RemoveButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full bg-text text-bg shadow after:absolute after:-inset-2.5"
    >
      <X className="size-3.5" strokeWidth={3} />
    </button>
  )
}

function FileChip({ icon, name, detail, onRemove }: { icon: ReactNode; name: string; detail: string; onRemove(): void }) {
  return (
    <div className="relative flex h-16 max-w-56 shrink-0 items-center gap-2.5 rounded-xl bg-surface-2 pr-4 pl-3">
      {icon}
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{name}</span>
        <span className="text-xs text-muted">{detail}</span>
      </div>
      <RemoveButton label={`Remove ${name}`} onClick={onRemove} />
    </div>
  )
}

interface AttachmentTrayProps {
  attachments: Attachment[]
  textFiles: TextFileDraft[]
  pending: number
  onRemoveAttachment(id: string): void
  onRemoveTextFile(id: string): void
}

export function AttachmentTray({ attachments, textFiles, pending, onRemoveAttachment, onRemoveTextFile }: AttachmentTrayProps) {
  const urls = useObjectUrls(attachments.filter((a) => a.kind === 'image'))

  return (
    <div className="flex gap-2.5 overflow-x-auto px-3 pt-3 pb-1">
      {attachments.map((a) =>
        a.kind === 'image' ? (
          <div key={a.id} className="relative size-16 shrink-0 rounded-xl bg-surface-2">
            {urls[a.id] && <img src={urls[a.id]} alt={a.name} className="size-full rounded-xl object-cover" />}
            <RemoveButton label={`Remove ${a.name}`} onClick={() => onRemoveAttachment(a.id)} />
          </div>
        ) : (
          <FileChip
            key={a.id}
            icon={<FileText className="size-6 shrink-0 text-muted" />}
            name={a.name}
            detail={`PDF · ${formatBytes(a.size)}`}
            onRemove={() => onRemoveAttachment(a.id)}
          />
        ),
      )}
      {textFiles.map((f) => (
        <FileChip
          key={f.id}
          icon={<FileCode className="size-6 shrink-0 text-muted" />}
          name={f.name}
          detail={formatBytes(f.size)}
          onRemove={() => onRemoveTextFile(f.id)}
        />
      ))}
      {Array.from({ length: pending }, (_, i) => (
        <div key={`pending-${i}`} className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-muted">
          <Spinner className="size-5" />
        </div>
      ))}
    </div>
  )
}
